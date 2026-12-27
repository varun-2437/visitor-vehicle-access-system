package com.vvas.access.utils

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.fragment.app.DialogFragment
import androidx.fragment.app.FragmentManager
import androidx.lifecycle.lifecycleScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.vvas.access.R
import com.vvas.access.data.api.SupabaseConfig
import com.vvas.access.data.storage.SessionManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * In-app Permanent Vehicle Registration dialog (1 vehicle per Parent / Faculty, 6m–4y validity)
 * with required Driver's License, RC Book, and Number Plate Photo capture/upload.
 */
object PermanentVehicleDialog {
    fun show(fragmentManager: FragmentManager) {
        PermanentVehicleSheet().show(fragmentManager, "PermanentVehicleSheet")
    }
}

class PermanentVehicleSheet : DialogFragment() {
    private val http = OkHttpClient()
    private val jsonType = "application/json".toMediaType()

    private var plateImageDataUri: String = ""
    private var pendingCameraUri: Uri? = null
    private var btnPlatePhotoRef: Button? = null

    private val galleryLauncher =
        registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
            if (uri != null) encodePlateUri(uri)
        }

    private val cameraLauncher =
        registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
            val uri = pendingCameraUri
            if (ok && uri != null) encodePlateUri(uri)
        }

    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) launchCamera() else {
                Toast.makeText(requireContext(), "Camera permission required", Toast.LENGTH_SHORT).show()
            }
        }

    private fun rpc(name: String, body: JSONObject): String? {
        val req = Request.Builder()
            .url("${SupabaseConfig.SUPABASE_URL}/rest/v1/rpc/$name")
            .header("apikey", SupabaseConfig.SUPABASE_ANON_KEY)
            .header("Authorization", "Bearer ${SupabaseConfig.SUPABASE_ANON_KEY}")
            .post(body.toString().toRequestBody(jsonType))
            .build()
        http.newCall(req).execute().use { resp ->
            val text = resp.body?.string()
            if (!resp.isSuccessful) throw RuntimeException(text ?: "HTTP ${resp.code}")
            return text
        }
    }

    private fun encodePlateUri(uri: Uri) {
        lifecycleScope.launch(Dispatchers.IO) {
            val encoded = runCatching {
                val input = requireContext().contentResolver.openInputStream(uri) ?: return@runCatching ""
                val bmp = BitmapFactory.decodeStream(input)
                input.close()
                if (bmp == null) return@runCatching ""
                val maxDim = 1024
                val ratio = minOf(maxDim.toFloat() / bmp.width, maxDim.toFloat() / bmp.height, 1f)
                val scaled = if (ratio < 1f) {
                    Bitmap.createScaledBitmap(bmp, (bmp.width * ratio).toInt(), (bmp.height * ratio).toInt(), true)
                } else bmp
                val out = ByteArrayOutputStream()
                scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
                "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            }.getOrDefault("")

            withContext(Dispatchers.Main) {
                if (encoded.isNotBlank()) {
                    plateImageDataUri = encoded
                    btnPlatePhotoRef?.apply {
                        text = "Plate Photo Attached (Tap to Change)"
                        setTextColor(Color.parseColor("#047857"))
                    }
                } else {
                    Toast.makeText(requireContext(), "Could not read selected image.", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    private fun launchCamera() {
        val ctx = requireContext()
        val file = File(ctx.cacheDir, "perm_plate_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", file)
        pendingCameraUri = uri
        cameraLauncher.launch(uri)
    }

    override fun onCreateDialog(savedInstanceState: Bundle?): android.app.Dialog {
        val ctx = requireContext()
        val user = SessionManager(ctx).currentUser
        val isFaculty = user?.role.equals("faculty", ignoreCase = true)
        val ownerRole = if (isFaculty) "faculty" else "parent"

        val dp = resources.displayMetrics.density
        val padH = (20 * dp).toInt()
        val padV = (14 * dp).toInt()
        val fieldH = (46 * dp).toInt()
        val gap = (10 * dp).toInt()

        val scroll = ScrollView(ctx).apply { setBackgroundColor(Color.WHITE) }
        val root = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            setPadding(padH, padV, padH, padV / 2)
        }
        scroll.addView(root)

        val tvSubtitle = TextView(ctx).apply {
            text = if (isFaculty) {
                "1 permanent vehicle (6 mo-4 yr). Optional RFID UID acts as backup."
            } else {
                "1 permanent vehicle (6 mo-4 yr). Guard verifies DL, RC & plate."
            }
            textSize = 12f
            setTextColor(Color.parseColor("#475569"))
            setPadding(0, 0, 0, gap)
        }
        root.addView(tvSubtitle)

        val tvStatus = TextView(ctx).apply {
            text = "Loading current registration..."
            textSize = 12f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(Color.parseColor("#8B1538"))
            setPadding((10 * dp).toInt(), (8 * dp).toInt(), (10 * dp).toInt(), (8 * dp).toInt())
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FDF2F4"))
                cornerRadius = 8 * dp
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = gap }
        }
        root.addView(tvStatus)

        fun styledField(hintText: String, caps: Boolean = false): EditText = EditText(ctx).apply {
            hint = hintText
            inputType = if (caps) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS else InputType.TYPE_CLASS_TEXT
            setTextColor(Color.parseColor("#0F172A"))
            setHintTextColor(Color.parseColor("#94A3B8"))
            textSize = 14f
            setPadding((14 * dp).toInt(), 0, (14 * dp).toInt(), 0)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F8FAFC"))
                setStroke((1 * dp).toInt(), Color.parseColor("#CBD5E1"))
                cornerRadius = 10 * dp
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                fieldH
            ).apply { bottomMargin = gap }
        }

        val etPlate = styledField("Vehicle Number Plate * (e.g. TN37CR4019)", caps = true)
        val etUnit = styledField(if (isFaculty) "Department / Cabin" else "Student Name / Roll No *")
        etUnit.setText(user?.flatNumber ?: "")
        val etLicense = styledField("Driver's License Number * (e.g. TN3720190012345)", caps = true)
        val etRcBook = styledField("RC Book Number * (e.g. RC-TN37CR4019)", caps = true)
        val etRfid = styledField("RFID Tag UID (optional fallback)", caps = true)

        val btnPhoto = Button(ctx).apply {
            text = "Upload Number Plate Photo *"
            textSize = 12.5f
            isAllCaps = false
            setTextColor(ContextCompat.getColor(ctx, R.color.primary_crimson))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FDF2F4"))
                setStroke((1 * dp).toInt(), ContextCompat.getColor(ctx, R.color.primary_crimson))
                cornerRadius = 10 * dp
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                fieldH
            ).apply { bottomMargin = gap }
            setOnClickListener {
                val options = arrayOf("Take Photo with Camera", "Choose Photo from Gallery")
                AlertDialog.Builder(ctx)
                    .setTitle("Number Plate Photo *")
                    .setItems(options) { _, which ->
                        if (which == 0) {
                            if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                                launchCamera()
                            } else {
                                cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                            }
                        } else {
                            galleryLauncher.launch("image/*")
                        }
                    }
                    .show()
            }
        }
        btnPlatePhotoRef = btnPhoto

        val lblValidity = TextView(ctx).apply {
            text = "Validity Period *"
            textSize = 12f
            setTextColor(Color.parseColor("#334155"))
            setPadding(0, 0, 0, (4 * dp).toInt())
        }
        val validityLabels = listOf("6 Months", "1 Year", "2 Years", "3 Years", "4 Years (Max)")
        val validityMonths = listOf(6, 12, 24, 36, 48)
        val spValidity = Spinner(ctx).apply {
            val spinnerAdapter = object : ArrayAdapter<String>(ctx, android.R.layout.simple_spinner_item, validityLabels) {
                override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                    val v = super.getView(position, convertView, parent) as TextView
                    v.setTextColor(Color.parseColor("#0F172A"))
                    v.textSize = 14f
                    v.setPadding((14 * dp).toInt(), 0, (14 * dp).toInt(), 0)
                    return v
                }
            }
            spinnerAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
            adapter = spinnerAdapter
            setSelection(1)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F8FAFC"))
                setStroke((1 * dp).toInt(), Color.parseColor("#CBD5E1"))
                cornerRadius = 10 * dp
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                fieldH
            ).apply { bottomMargin = gap }
        }

        root.addView(etPlate)
        root.addView(etUnit)
        root.addView(etLicense)
        root.addView(etRcBook)
        root.addView(btnPhoto)
        root.addView(lblValidity)
        root.addView(spValidity)
        if (isFaculty) {
            root.addView(etRfid)
        }

        val dialog = MaterialAlertDialogBuilder(ctx, com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog)
            .setTitle(if (isFaculty) "Faculty Permanent Vehicle" else "Permanent Vehicle")
            .setView(scroll)
            .setNegativeButton("Close", null)
            .setPositiveButton("Save Vehicle", null)
            .create()

        dialog.setOnShowListener {
            val maxW = minOf(
                (ctx.resources.displayMetrics.widthPixels * 0.92f).toInt(),
                (440 * dp).toInt()
            )
            dialog.window?.setLayout(maxW, android.view.ViewGroup.LayoutParams.WRAP_CONTENT)
            dialog.window?.setBackgroundDrawable(GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = 18 * dp
            })
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).apply {
                setTextColor(ContextCompat.getColor(ctx, R.color.primary_crimson))
                setOnClickListener {
                    if (user == null) return@setOnClickListener
                    val plate = etPlate.text.toString().replace(Regex("[^A-Za-z0-9]"), "").uppercase()
                    if (plate.isEmpty()) {
                        Toast.makeText(ctx, "Enter a valid vehicle plate number.", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    val unit = etUnit.text.toString().trim().ifEmpty { null }
                    if (!isFaculty && unit == null) {
                        Toast.makeText(ctx, "Student Name / Roll No is required for Parent mapping.", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    val license = etLicense.text.toString().trim().uppercase().ifEmpty { null }
                    val rcBook = etRcBook.text.toString().trim().uppercase().ifEmpty { null }
                    if (license == null || rcBook == null) {
                        Toast.makeText(ctx, "Driver's License & RC Book numbers are required.", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    if (plateImageDataUri.isBlank()) {
                        Toast.makeText(ctx, "Please upload or capture the vehicle number plate photo.", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    val months = validityMonths[spValidity.selectedItemPosition]
                    val rfid = if (isFaculty) etRfid.text.toString().trim().uppercase().ifEmpty { null } else null

                    lifecycleScope.launch {
                        try {
                            withContext(Dispatchers.IO) {
                                rpc(
                                    "vvas_upsert_permanent_vehicle",
                                    JSONObject().apply {
                                        put("p_user_id", user.id)
                                        put("p_owner_role", ownerRole)
                                        put("p_vehicle_number", plate)
                                        put("p_validity_months", months)
                                        if (unit != null) put("p_student_or_dept", unit) else put("p_student_or_dept", JSONObject.NULL)
                                        if (rfid != null) put("p_rfid_tag_uid", rfid) else put("p_rfid_tag_uid", JSONObject.NULL)
                                        put("p_driver_license_number", license)
                                        put("p_rc_book_number", rcBook)
                                        put("p_plate_image_url", plateImageDataUri)
                                    }
                                )
                            }
                            Toast.makeText(ctx, "Saved! Pending guard verification.", Toast.LENGTH_LONG).show()
                            dialog.dismiss()
                        } catch (e: Exception) {
                            Toast.makeText(ctx, "Failed: ${e.localizedMessage}", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
            dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).setTextColor(Color.parseColor("#475569"))

            if (user != null) {
                lifecycleScope.launch {
                    try {
                        val raw = withContext(Dispatchers.IO) {
                            rpc("vvas_get_my_permanent_vehicle", JSONObject().put("p_user_id", user.id))
                        }
                        if (!raw.isNullOrBlank() && raw != "null") {
                            val obj = JSONObject(raw)
                            etPlate.setText(obj.optString("vehicle_number", ""))
                            etUnit.setText(obj.optString("student_or_dept", user.flatNumber ?: ""))
                            etLicense.setText(obj.optString("driver_license_number", ""))
                            etRcBook.setText(obj.optString("rc_book_number", ""))
                            etRfid.setText(obj.optString("rfid_tag_uid", ""))
                            val existingImg = obj.optString("plate_image_url", "")
                            if (existingImg.isNotBlank() && existingImg != "null") {
                                plateImageDataUri = existingImg
                                btnPhoto.text = "Plate Photo On File (Tap to Replace)"
                                btnPhoto.setTextColor(Color.parseColor("#047857"))
                            }
                            val m = obj.optInt("validity_months", 12)
                            val idx = validityMonths.indexOf(m)
                            if (idx >= 0) spValidity.setSelection(idx)
                            val vStatus = obj.optString("verification_status", "pending").uppercase()
                            val validUntil = obj.optString("valid_until", "").take(10)
                            tvStatus.text = "Status: $vStatus  •  Valid until: $validUntil"
                        } else {
                            tvStatus.text = "No permanent vehicle registered yet (max 1 vehicle)."
                        }
                    } catch (_: Exception) {
                        tvStatus.text = "Ready to register 1 permanent vehicle."
                    }
                }
            }
        }
        return dialog
    }
}
