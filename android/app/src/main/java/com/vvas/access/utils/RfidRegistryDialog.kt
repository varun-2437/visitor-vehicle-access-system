package com.vvas.access.utils

import android.content.Context
import android.text.InputType
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleCoroutineScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.vvas.access.R
import com.vvas.access.data.api.ApiClient
import com.vvas.access.data.model.RegisterRfidRequest
import com.vvas.access.data.model.RevokeRfidRequest
import com.vvas.access.data.model.RfidTag
import com.vvas.access.data.model.VerifyRfidRequest
import kotlinx.coroutines.launch

/**
 * Shared light-themed dialog for viewing, registering, revoking, and test-scanning
 * pre-registered RFID tags from Supabase.
 */
object RfidRegistryDialog {

    fun show(context: Context, scope: LifecycleCoroutineScope, canManage: Boolean, onUpdated: (() -> Unit)? = null) {
        scope.launch {
            val tags = runCatching { ApiClient.getService(context).getRfidTags() }.getOrElse {
                Toast.makeText(context, "Failed to load RFID tags: ${it.localizedMessage}", Toast.LENGTH_LONG).show()
                return@launch
            }

            if (tags.isEmpty()) {
                val builder = MaterialAlertDialogBuilder(context)
                    .setTitle("Pre-Registered RFID Registry")
                    .setMessage("No RFID tags registered yet.")
                    .setNegativeButton("Close", null)
                if (canManage) {
                    builder.setPositiveButton("Register Tag") { _, _ ->
                        showRegisterDialog(context, scope, onUpdated)
                    }
                }
                builder.show()
                return@launch
            }

            val items = tags.map { t ->
                val state = if (t.isActive) "ACTIVE" else "REVOKED"
                val loc = t.lastStatus.uppercase()
                "${t.tagUid} • ${t.vehicleNumber}\n${t.ownerName} (${t.roleLabel}) — $state • $loc"
            }.toTypedArray()

            val builder = MaterialAlertDialogBuilder(context)
                .setTitle("Pre-Registered RFID Registry (${tags.size})")
                .setItems(items) { _, idx ->
                    showTagActions(context, scope, tags[idx], canManage, onUpdated)
                }
                .setNegativeButton("Close", null)

            if (canManage) {
                builder.setPositiveButton("+ Register Tag") { _, _ ->
                    showRegisterDialog(context, scope, onUpdated)
                }
            }
            builder.show()
        }
    }

    private fun showTagActions(
        context: Context,
        scope: LifecycleCoroutineScope,
        tag: RfidTag,
        canManage: Boolean,
        onUpdated: (() -> Unit)?
    ) {
        val options = mutableListOf("Simulate RFID Scan (Test Servo)")
        if (canManage) {
            options.add(if (tag.isActive) "Revoke Access" else "Restore Access")
            options.add("Delete Tag")
        }

        MaterialAlertDialogBuilder(context)
            .setTitle("${tag.tagUid} • ${tag.vehicleNumber}")
            .setItems(options.toTypedArray()) { _, which ->
                when (options[which]) {
                    "Simulate RFID Scan (Test Servo)" -> {
                        scope.launch {
                            runCatching { ApiClient.getService(context).verifyRfid(VerifyRfidRequest(tag.tagUid)) }
                                .onSuccess { res ->
                                    val prefix = if (res.granted) "SERVO 1 OPEN" else "DENIED"
                                    Toast.makeText(context, "$prefix: ${res.message}", Toast.LENGTH_LONG).show()
                                    onUpdated?.invoke()
                                }
                                .onFailure { err ->
                                    Toast.makeText(context, "Scan failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                                }
                        }
                    }
                    "Revoke Access", "Restore Access" -> {
                        val revoke = tag.isActive
                        scope.launch {
                            runCatching {
                                ApiClient.getService(context).revokeRfidTag(
                                    tag.id,
                                    RevokeRfidRequest(revoke = revoke, reason = "Updated via Android")
                                )
                            }.onSuccess {
                                Toast.makeText(
                                    context,
                                    if (revoke) "RFID access revoked" else "RFID access restored",
                                    Toast.LENGTH_SHORT
                                ).show()
                                show(context, scope, canManage, onUpdated)
                            }.onFailure { err ->
                                Toast.makeText(context, "Update failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                    "Delete Tag" -> {
                        scope.launch {
                            runCatching { ApiClient.getService(context).deleteRfidTag(tag.id) }
                                .onSuccess {
                                    Toast.makeText(context, "RFID tag deleted", Toast.LENGTH_SHORT).show()
                                    show(context, scope, canManage, onUpdated)
                                }
                                .onFailure { err ->
                                    Toast.makeText(context, "Delete failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                                }
                        }
                    }
                }
            }
            .setNegativeButton("Back") { _, _ -> show(context, scope, canManage, onUpdated) }
            .show()
    }

    private fun showRegisterDialog(
        context: Context,
        scope: LifecycleCoroutineScope,
        onUpdated: (() -> Unit)?
    ) {
        val dp = context.resources.displayMetrics.density
        val pad = (18 * dp).toInt()
        val gap = (8 * dp).toInt()
        val fieldH = (44 * dp).toInt()

        val layout = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
        }

        fun styledField(hintText: String, caps: Boolean = false): EditText = EditText(context).apply {
            hint = hintText
            inputType = if (caps) {
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            } else {
                InputType.TYPE_CLASS_TEXT
            }
            setBackgroundResource(R.drawable.bg_input_field)
            setTextColor(ContextCompat.getColor(context, R.color.text_primary))
            setHintTextColor(ContextCompat.getColor(context, R.color.text_muted))
            textSize = 14f
            setPadding((12 * dp).toInt(), 0, (12 * dp).toInt(), 0)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                fieldH
            ).apply { bottomMargin = gap }
        }

        val etUid = styledField("RFID Tag UID (e.g. A1B2C3D4) *", caps = true)
        val etOwner = styledField("Owner Full Name *")
        val etPlate = styledField("Vehicle Plate (e.g. TN01AB1234) *", caps = true)
        val etFlat = styledField("Flat / Dept (optional)")
        val spRole = Spinner(context).apply {
            adapter = ArrayAdapter(
                context,
                android.R.layout.simple_spinner_dropdown_item,
                listOf("Resident", "Faculty", "Staff", "VIP")
            )
        }

        layout.addView(etUid)
        layout.addView(etOwner)
        layout.addView(etPlate)
        layout.addView(etFlat)
        layout.addView(spRole)

        MaterialAlertDialogBuilder(context)
            .setTitle("Register Pre-Approved RFID Tag")
            .setView(layout)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Register") { _, _ ->
                val uid = etUid.text.toString().trim().uppercase()
                val owner = etOwner.text.toString().trim()
                val plate = etPlate.text.toString().trim().uppercase()
                val flat = etFlat.text.toString().trim().ifEmpty { null }
                val role = spRole.selectedItem.toString()

                if (uid.isEmpty() || owner.isEmpty() || plate.isEmpty()) {
                    Toast.makeText(context, "Tag UID, Owner, and Vehicle Plate are required", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                scope.launch {
                    runCatching {
                        ApiClient.getService(context).registerRfidTag(
                            RegisterRfidRequest(uid, owner, plate, role, flat)
                        )
                    }.onSuccess {
                        Toast.makeText(context, "RFID tag $uid registered!", Toast.LENGTH_SHORT).show()
                        show(context, scope, true, onUpdated)
                    }.onFailure { err ->
                        Toast.makeText(context, "Failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                    }
                }
            }
            .show()
    }
}
