package com.vvas.access.utils

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleCoroutineScope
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

/**
 * In-app Permanent Vehicle Registration dialog (1 vehicle per Parent / Faculty, 6m–4y validity).
 * Talks directly to Supabase RPCs vvas_get_my_permanent_vehicle & vvas_upsert_permanent_vehicle.
 */
object PermanentVehicleDialog {
    private val http = OkHttpClient()
    private val jsonType = "application/json".toMediaType()

    private fun rpc(name: String, body: JSONObject): String? {
        val req = Request.Builder()
            .url("${SupabaseConfig.SUPABASE_URL}/rest/v1/rpc/$name")
            .header("apikey", SupabaseConfig.SUPABASE_ANON_KEY)
            .header("Authorization", "Bearer ${SupabaseConfig.SUPABASE_ANON_KEY}")
            .post(body.toString().toRequestBody(jsonType))
            .build()
        http.newCall(req).execute().use { resp ->
            val text = resp.body?.string()
            if (!resp.isSuccessful) {
                throw RuntimeException(text ?: "HTTP ${resp.code}")
            }
            return text
        }
    }

    fun show(context: Context, scope: LifecycleCoroutineScope) {
        val session = SessionManager(context)
        val user = session.currentUser ?: run {
            Toast.makeText(context, "Please sign in first.", Toast.LENGTH_SHORT).show()
            return
        }
        val isFaculty = user.role.equals("faculty", ignoreCase = true)
        val ownerRole = if (isFaculty) "faculty" else "parent"

        val dp = context.resources.displayMetrics.density
        val padH = (20 * dp).toInt()
        val padV = (14 * dp).toInt()
        val fieldH = (46 * dp).toInt()
        val gap = (10 * dp).toInt()

        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            setPadding(padH, padV, padH, padV / 2)
        }

        val tvSubtitle = TextView(context).apply {
            text = if (isFaculty) {
                "Register 1 permanent vehicle (6 mo–4 yr) for ANPR entry/exit. Optional RFID UID works as fallback if plate is tampered."
            } else {
                "Register 1 permanent vehicle (6 mo–4 yr) for recurring student visits. Once verified by a guard, ANPR grants entry/exit automatically."
            }
            textSize = 12f
            setTextColor(Color.parseColor("#475569"))
            setPadding(0, 0, 0, gap)
        }
        root.addView(tvSubtitle)

        val tvStatus = TextView(context).apply {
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

        fun styledField(hintText: String, caps: Boolean = false): EditText = EditText(context).apply {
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
        val etUnit = styledField(if (isFaculty) "Department / Cabin" else "Student Name / Roll No * (Mapped)")
        etUnit.setText(user.flatNumber ?: "")
        val etLicense = styledField("Driver's License Number * (e.g. TN3720190012345)", caps = true)
        val etRcBook = styledField("RC Book Number * (e.g. RC-TN37CR4019)", caps = true)
        val etRfid = styledField("RFID Tag UID (optional fallback)", caps = true)

        val lblValidity = TextView(context).apply {
            text = "Validity Period *"
            textSize = 12f
            setTextColor(Color.parseColor("#334155"))
            setPadding(0, 0, 0, (4 * dp).toInt())
        }
        val validityLabels = listOf("6 Months", "1 Year", "2 Years", "3 Years", "4 Years (Max)")
        val validityMonths = listOf(6, 12, 24, 36, 48)
        val spValidity = Spinner(context).apply {
            val spinnerAdapter = object : ArrayAdapter<String>(context, android.R.layout.simple_spinner_item, validityLabels) {
                override fun getView(position: Int, convertView: android.view.View?, parent: android.view.ViewGroup): android.view.View {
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

        val lblDocNote = TextView(context).apply {
            text = "Required for guard verification: Number plate photo, Driver's License, and RC Book."
            textSize = 11f
            setTextColor(Color.parseColor("#64748B"))
            setPadding(0, 0, 0, gap)
        }

        root.addView(etPlate)
        root.addView(etUnit)
        root.addView(etLicense)
        root.addView(etRcBook)
        root.addView(lblValidity)
        root.addView(spValidity)
        if (isFaculty) {
            root.addView(etRfid)
        }
        root.addView(lblDocNote)

        val dialog = MaterialAlertDialogBuilder(context, com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog)
            .setTitle(if (isFaculty) "Faculty Permanent Vehicle" else "Permanent Vehicle Registration")
            .setView(root)
            .setNegativeButton("Close", null)
            .setPositiveButton("Save & Submit for Verification", null)
            .create()

        dialog.setOnShowListener {
            dialog.window?.setBackgroundDrawable(GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = 18 * dp
            })
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).apply {
                setTextColor(ContextCompat.getColor(context, R.color.primary_crimson))
                setOnClickListener {
                    val plate = etPlate.text.toString().replace(Regex("[^A-Za-z0-9]"), "").uppercase()
                    if (plate.isEmpty()) {
                        Toast.makeText(context, "Enter a valid vehicle plate number.", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    val unit = etUnit.text.toString().trim().ifEmpty { null }
                    if (!isFaculty && unit == null) {
                        Toast.makeText(context, "Student Name / Roll No is required for Parent mapping.", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    val license = etLicense.text.toString().trim().uppercase().ifEmpty { null }
                    val rcBook = etRcBook.text.toString().trim().uppercase().ifEmpty { null }
                    if (license == null || rcBook == null) {
                        Toast.makeText(context, "Driver's License & RC Book numbers are required.", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    val months = validityMonths[spValidity.selectedItemPosition]
                    val rfid = if (isFaculty) etRfid.text.toString().trim().uppercase().ifEmpty { null } else null

                    scope.launch {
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
                                    }
                                )
                            }
                            Toast.makeText(context, "Saved! Pending guard verification.", Toast.LENGTH_LONG).show()
                            dialog.dismiss()
                        } catch (e: Exception) {
                            Toast.makeText(context, "Failed: ${e.localizedMessage}", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
            dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).setTextColor(Color.parseColor("#475569"))

            scope.launch {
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

        dialog.show()
    }
}
