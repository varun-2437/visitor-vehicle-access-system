package com.vvas.access.ui.resident

import android.app.Dialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.Toast
import androidx.core.content.ContextCompat
import com.vvas.access.R
import com.vvas.access.data.api.ApiClient
import com.vvas.access.data.model.VerifyQrRequest
import com.vvas.access.data.model.VisitorPass
import com.vvas.access.data.storage.SessionManager
import com.vvas.access.databinding.DialogPassDetailBinding
import com.vvas.access.utils.DateTimeUtils
import com.vvas.access.utils.QRCodeGenerator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class PassDetailDialog(
    context: Context,
    private val pass: VisitorPass,
    private val gateCheckMode: Boolean = false,
    private val onPassUpdated: ((VisitorPass, String) -> Unit)? = null,
    private val onExitMarked: (() -> Unit)? = null
) : Dialog(context) {

    constructor(
        context: Context,
        pass: VisitorPass,
        onExitMarked: (() -> Unit)?
    ) : this(context, pass, gateCheckMode = false, onPassUpdated = null, onExitMarked = onExitMarked)

    private lateinit var binding: DialogPassDetailBinding
    private val dialogScope = CoroutineScope(Dispatchers.Main + SupervisorJob())
    private var currentPass: VisitorPass = pass

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        binding = DialogPassDetailBinding.inflate(layoutInflater)
        setContentView(binding.root)

        window?.setBackgroundDrawableResource(android.R.color.transparent)
        bindPassUi()

        binding.btnCopyToken.setOnClickListener {
            val token = currentPass.qrToken.orEmpty()
            if (token.isNotBlank()) {
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("VVAS Pass Token", token))
                binding.btnCopyToken.text = "Copied"
                binding.btnCopyToken.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_check_circle, 0, 0, 0)
                Toast.makeText(context, "Pass token copied", Toast.LENGTH_SHORT).show()
            }
        }

        binding.btnTopClose.setOnClickListener { dismiss() }
        binding.btnCloseDialog.setOnClickListener { dismiss() }
    }

    private fun bindPassUi() {
        val p = currentPass
        binding.tvDialogPassId.text = "PASS REF: ${DateTimeUtils.formatPassId(p.id)}"
        binding.tvDialogVisitor.text = p.visitorName

        val plate = p.vehicleNumber?.trim()?.uppercase()
        if (!plate.isNullOrEmpty()) {
            binding.tvDialogVehicle.text = plate
            binding.tvDialogVehicle.setBackgroundResource(R.drawable.bg_pass_plate_yellow)
            binding.tvDialogVehicle.setTextColor(Color.BLACK)
        } else {
            binding.tvDialogVehicle.text = "Walk-in / No Vehicle"
            binding.tvDialogVehicle.background = null
            binding.tvDialogVehicle.setTextColor(Color.parseColor("#64748B"))
        }

        binding.tvDialogHostName.text = p.resident?.fullName
            ?: p.resident?.username?.let { "@$it" }
            ?: "Host"
        binding.tvDialogHostFlat.text = p.resident?.flatNumber?.takeIf { it.isNotBlank() }
            ?: "Campus Gate"
        binding.tvDialogPurpose.text = p.purpose?.takeIf { it.isNotBlank() }
            ?: "Visitor Access"

        binding.tvDialogIssued.text = DateTimeUtils.formatDateTime(p.createdAt)
        binding.tvDialogExpires.text = DateTimeUtils.formatDateTime(p.expiresAt)

        val token = p.qrToken.orEmpty()
        val isHardwareOrPerm = token.startsWith("RFID-") || token.startsWith("PERM-")
        binding.tvDialogToken.text = when {
            token.startsWith("RFID-") -> "RFID TAG: $token"
            token.startsWith("PERM-") -> "PERMANENT PASS: $token"
            token.isNotBlank() -> "TOKEN: $token"
            else -> "TOKEN: —"
        }
        binding.btnCopyToken.visibility = if (isHardwareOrPerm || token.isBlank()) {
            android.view.View.GONE
        } else {
            android.view.View.VISIBLE
        }
        if (token.isNotBlank()) {
            val qrBitmap = QRCodeGenerator.generateQRCode(token, 600)
            if (qrBitmap != null) {
                binding.ivQrCode.setImageBitmap(qrBitmap)
            }
        }

        val normalizedStatus = p.status?.lowercase() ?: "not_inside"
        when (normalizedStatus) {
            "in_campus", "used" -> {
                binding.tvDialogStatus.text = "ACTIVE PASS — VEHICLE INSIDE CAMPUS"
                binding.tvDialogStatus.setBackgroundResource(R.drawable.bg_status_in_campus)
                binding.tvDialogStatus.setTextColor(ContextCompat.getColor(context, R.color.status_in_campus))
            }
            "not_inside", "approved", "pending" -> {
                binding.tvDialogStatus.text = "PRE-APPROVED (AWAITING ENTRY)"
                binding.tvDialogStatus.setBackgroundResource(R.drawable.bg_status_not_inside)
                binding.tvDialogStatus.setTextColor(ContextCompat.getColor(context, R.color.status_not_inside))
            }
            "exited" -> {
                binding.tvDialogStatus.text = "VISIT COMPLETED (VEHICLE EXITED)"
                binding.tvDialogStatus.setBackgroundResource(R.drawable.bg_status_exited)
                binding.tvDialogStatus.setTextColor(ContextCompat.getColor(context, R.color.status_exited))
            }
            else -> {
                binding.tvDialogStatus.text = "PASS EXPIRED (INVALID FOR ENTRY)"
                binding.tvDialogStatus.setBackgroundResource(R.drawable.bg_status_expired)
                binding.tvDialogStatus.setTextColor(ContextCompat.getColor(context, R.color.status_expired))
            }
        }

        val userRole = SessionManager(context).userRole
        val isStaff = userRole == "admin" || userRole == "guard" || userRole == "camera"
        val isInside = normalizedStatus == "in_campus" || normalizedStatus == "used"
        val isAwaitingEntry = normalizedStatus == "not_inside" || normalizedStatus == "approved" || normalizedStatus == "pending"

        binding.btnMarkEntryDialog.isEnabled = true
        binding.btnMarkEntryDialog.text = "Approve & Log ENTRY"
        binding.btnMarkExitDialog.isEnabled = true
        binding.btnMarkExitDialog.text = if (gateCheckMode) "Approve & Log EXIT" else "Mark Vehicle as Exited"

        if (gateCheckMode && isStaff) {
            if (isAwaitingEntry) {
                binding.btnMarkEntryDialog.visibility = View.VISIBLE
                binding.btnMarkEntryDialog.setOnClickListener { performGateVerify("entry") }
                binding.btnMarkExitDialog.visibility = View.GONE
            } else if (isInside) {
                binding.btnMarkEntryDialog.visibility = View.GONE
                binding.btnMarkExitDialog.visibility = View.VISIBLE
                binding.btnMarkExitDialog.setOnClickListener { performGateVerify("exit") }
            } else {
                binding.btnMarkEntryDialog.visibility = View.GONE
                binding.btnMarkExitDialog.visibility = View.GONE
            }
            binding.btnCloseDialog.text = "Done / Next Pass"
        } else if ((userRole == "admin" || userRole == "guard") && isInside && onExitMarked != null) {
            binding.btnMarkEntryDialog.visibility = View.GONE
            binding.btnMarkExitDialog.visibility = View.VISIBLE
            binding.btnMarkExitDialog.setOnClickListener { performMarkExit() }
        } else {
            binding.btnMarkEntryDialog.visibility = View.GONE
            binding.btnMarkExitDialog.visibility = View.GONE
        }
    }

    private fun performGateVerify(action: String) {
        val token = currentPass.qrToken.orEmpty().trim()
        if (token.isEmpty()) return

        binding.btnMarkEntryDialog.isEnabled = false
        binding.btnMarkExitDialog.isEnabled = false
        if (action == "entry") binding.btnMarkEntryDialog.text = "Logging Entry..."
        else binding.btnMarkExitDialog.text = "Logging Exit..."

        dialogScope.launch {
            try {
                val api = ApiClient.getService(context)
                val res = withContext(Dispatchers.IO) {
                    api.verifyQr(VerifyQrRequest(token, action))
                }
                if (res.valid) {
                    res.visitorPass?.let { currentPass = it }
                    bindPassUi()
                    val msg = res.message.ifBlank { "${action.uppercase()} approved for ${currentPass.vehicleNumber ?: currentPass.visitorName}" }
                    Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                    onPassUpdated?.invoke(currentPass, msg)
                    onExitMarked?.invoke()

                    // Trigger physical Pico gate servo non-blockingly if running
                    launch(Dispatchers.IO) {
                        runCatching {
                            api.triggerGateOpen(
                                mapOf(
                                    "action" to action,
                                    "vehicle_number" to (currentPass.vehicleNumber ?: ""),
                                    "source" to "android_qr"
                                )
                            )
                        }
                    }
                } else {
                    Toast.makeText(context, res.message.ifBlank { "Verification rejected" }, Toast.LENGTH_LONG).show()
                    bindPassUi()
                }
            } catch (e: Exception) {
                Toast.makeText(context, "Error: ${e.localizedMessage}", Toast.LENGTH_LONG).show()
                bindPassUi()
            }
        }
    }

    private fun performMarkExit() {
        binding.btnMarkExitDialog.isEnabled = false
        binding.btnMarkExitDialog.text = "Marking Exit..."

        dialogScope.launch {
            try {
                val api = ApiClient.getService(context)
                val token = currentPass.qrToken.orEmpty()
                val (valid, msg) = when {
                    currentPass.id <= -100000 || token.startsWith("PERM-") -> {
                        val permId = if (token.startsWith("PERM-")) {
                            token.removePrefix("PERM-").toIntOrNull() ?: ((-currentPass.id) - 100000)
                        } else {
                            (-currentPass.id) - 100000
                        }
                        withContext(Dispatchers.IO) {
                            api.logPermanentVehicleAccess(
                                permId,
                                mapOf("action" to "exit", "access_method" to "manual")
                            )
                        }
                        true to "Permanent vehicle ${currentPass.vehicleNumber ?: ""} marked as exited!"
                    }
                    currentPass.id < 0 && token.startsWith("RFID-") -> {
                        val uid = token.removePrefix("RFID-")
                        val res = withContext(Dispatchers.IO) {
                            api.verifyRfid(com.vvas.access.data.model.VerifyRfidRequest(uid, "exit"))
                        }
                        res.granted to res.message.ifBlank { "RFID vehicle marked as exited!" }
                    }
                    else -> {
                        val res = api.markPassExit(currentPass.id)
                        res.valid to res.message.ifBlank { "Vehicle marked as exited!" }
                    }
                }
                if (valid) {
                    Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                    launch(Dispatchers.IO) {
                        runCatching {
                            api.triggerGateOpen(
                                mapOf(
                                    "action" to "exit",
                                    "vehicle_number" to (currentPass.vehicleNumber ?: ""),
                                    "source" to "android_mark_exit"
                                )
                            )
                        }
                    }
                    onExitMarked?.invoke()
                    dismiss()
                } else {
                    Toast.makeText(context, msg.ifBlank { "Could not mark exit" }, Toast.LENGTH_LONG).show()
                    binding.btnMarkExitDialog.isEnabled = true
                    binding.btnMarkExitDialog.text = "Mark Vehicle as Exited"
                }
            } catch (e: Exception) {
                Toast.makeText(context, "Error: ${e.localizedMessage}", Toast.LENGTH_LONG).show()
                binding.btnMarkExitDialog.isEnabled = true
                binding.btnMarkExitDialog.text = "Mark Vehicle as Exited"
            }
        }
    }

    override fun onStart() {
        super.onStart()
        val dp = context.resources.displayMetrics.density
        val width = minOf(
            (context.resources.displayMetrics.widthPixels * 0.94).toInt(),
            (460 * dp).toInt()
        )
        window?.setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT)
    }

    override fun onStop() {
        super.onStop()
        dialogScope.cancel()
    }
}
