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
import com.vvas.access.data.model.RfidHardwareJobRequest
import com.vvas.access.data.model.RfidTag
import com.vvas.access.data.model.VerifyRfidRequest
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Shared light-themed dialog for viewing, adding, removing, giving/removing access,
 * and reading/writing/rewriting physical RFID cards via the Pico W RC522 reader.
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
                    builder.setPositiveButton("+ Add RFID") { _, _ ->
                        showRegisterDialog(context, scope, null, null, onUpdated)
                    }
                    builder.setNeutralButton("Read Card (Pico)") { _, _ ->
                        runHardwareJob(context, scope, "read", "", canManage, onUpdated)
                    }
                }
                builder.show()
                return@launch
            }

            val dp = context.resources.displayMetrics.density
            val scroll = android.widget.ScrollView(context).apply {
                setBackgroundColor(android.graphics.Color.WHITE)
            }
            val listContainer = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding((16 * dp).toInt(), (8 * dp).toInt(), (16 * dp).toInt(), (8 * dp).toInt())
            }
            var dialogRef: androidx.appcompat.app.AlertDialog? = null

            tags.forEach { t ->
                val card = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding((14 * dp).toInt(), (12 * dp).toInt(), (14 * dp).toInt(), (12 * dp).toInt())
                    background = android.graphics.drawable.GradientDrawable().apply {
                        setColor(android.graphics.Color.parseColor("#F8FAFC"))
                        setStroke((1 * dp).toInt(), android.graphics.Color.parseColor("#E2E8F0"))
                        cornerRadius = 12 * dp
                    }
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { bottomMargin = (10 * dp).toInt() }
                    isClickable = true
                    isFocusable = true
                    setOnClickListener {
                        dialogRef?.dismiss()
                        showTagActions(context, scope, t, canManage, onUpdated)
                    }
                }

                val topRow = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = android.view.Gravity.CENTER_VERTICAL
                }
                val tvPlate = android.widget.TextView(context).apply {
                    text = t.vehicleNumber
                    textSize = 15f
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                    setTextColor(android.graphics.Color.parseColor("#0F172A"))
                    layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                }
                val tvAccess = android.widget.TextView(context).apply {
                    text = if (t.isActive) "ACTIVE" else "REVOKED"
                    textSize = 10f
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                    setTextColor(android.graphics.Color.parseColor(if (t.isActive) "#047857" else "#B91C1C"))
                    setPadding((8 * dp).toInt(), (3 * dp).toInt(), (8 * dp).toInt(), (3 * dp).toInt())
                    background = android.graphics.drawable.GradientDrawable().apply {
                        setColor(android.graphics.Color.parseColor(if (t.isActive) "#D1FAE5" else "#FEE2E2"))
                        cornerRadius = 99 * dp
                    }
                }
                topRow.addView(tvPlate)
                topRow.addView(tvAccess)

                val tvOwner = android.widget.TextView(context).apply {
                    text = "${t.ownerName} • ${t.roleLabel}"
                    textSize = 13f
                    setTextColor(android.graphics.Color.parseColor("#334155"))
                    setPadding(0, (4 * dp).toInt(), 0, (2 * dp).toInt())
                }
                val tvMeta = android.widget.TextView(context).apply {
                    text = "UID: ${t.tagUid}  •  Status: ${t.lastStatus.uppercase()}"
                    textSize = 11f
                    setTextColor(android.graphics.Color.parseColor("#64748B"))
                }

                card.addView(topRow)
                card.addView(tvOwner)
                card.addView(tvMeta)
                listContainer.addView(card)
            }
            scroll.addView(listContainer)

            val builder = MaterialAlertDialogBuilder(context, com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog)
                .setTitle("RFID Registry (${tags.size})")
                .setView(scroll)
                .setNegativeButton("Close", null)

            if (canManage) {
                builder.setPositiveButton("+ Add RFID") { _, _ ->
                    showRegisterDialog(context, scope, null, null, onUpdated)
                }
                builder.setNeutralButton("Read/Write Card") { _, _ ->
                    showHardwareMenu(context, scope, canManage, onUpdated)
                }
            }
            val dlg = builder.create()
            dialogRef = dlg
            dlg.setOnShowListener {
                dlg.window?.setBackgroundDrawable(android.graphics.drawable.GradientDrawable().apply {
                    setColor(android.graphics.Color.WHITE)
                    cornerRadius = 18 * dp
                })
                dlg.getButton(android.app.AlertDialog.BUTTON_POSITIVE)?.setTextColor(ContextCompat.getColor(context, R.color.primary_crimson))
                dlg.getButton(android.app.AlertDialog.BUTTON_NEGATIVE)?.setTextColor(android.graphics.Color.parseColor("#475569"))
                dlg.getButton(android.app.AlertDialog.BUTTON_NEUTRAL)?.setTextColor(android.graphics.Color.parseColor("#334155"))
            }
            dlg.show()
        }
    }

    fun openHardwareMenu(
        context: Context,
        scope: LifecycleCoroutineScope,
        canManage: Boolean,
        onUpdated: (() -> Unit)?
    ) = showHardwareMenu(context, scope, canManage, onUpdated)

    fun openTagActions(
        context: Context,
        scope: LifecycleCoroutineScope,
        tag: RfidTag,
        canManage: Boolean,
        onUpdated: (() -> Unit)?
    ) = showTagActions(context, scope, tag, canManage, onUpdated)

    fun openRegisterDialog(
        context: Context,
        scope: LifecycleCoroutineScope,
        onUpdated: (() -> Unit)?
    ) = showRegisterDialog(context, scope, null, null, onUpdated)

    private fun showHardwareMenu(
        context: Context,
        scope: LifecycleCoroutineScope,
        canManage: Boolean,
        onUpdated: (() -> Unit)?
    ) {
        val options = arrayOf("Read Physical RFID Card (Pico)", "Write / Rewrite Data to Card (Pico)")
        MaterialAlertDialogBuilder(context)
            .setTitle("Physical RFID Reader / Writer")
            .setItems(options) { _, which ->
                if (which == 0) {
                    runHardwareJob(context, scope, "read", "", canManage, onUpdated)
                } else {
                    val dp = context.resources.displayMetrics.density
                    val et = EditText(context).apply {
                        hint = "Data / Vehicle Plate (max 16 chars)"
                        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
                        setPadding((16 * dp).toInt(), (12 * dp).toInt(), (16 * dp).toInt(), (12 * dp).toInt())
                    }
                    MaterialAlertDialogBuilder(context)
                        .setTitle("Write / Rewrite Card (Block 4)")
                        .setView(et)
                        .setNegativeButton("Cancel", null)
                        .setPositiveButton("Write to Card") { _, _ ->
                            val text = et.text.toString().trim().uppercase().take(16)
                            if (text.isNotEmpty()) {
                                runHardwareJob(context, scope, "write", text, canManage, onUpdated)
                            }
                        }
                        .show()
                }
            }
            .setNegativeButton("Back") { _, _ -> show(context, scope, canManage, onUpdated) }
            .show()
    }

    private fun runHardwareJob(
        context: Context,
        scope: LifecycleCoroutineScope,
        command: String,
        payloadText: String,
        canManage: Boolean,
        onUpdated: (() -> Unit)?
    ) {
        Toast.makeText(
            context,
            if (command == "read") "Tap RFID card on Pico RC522 within 15s..."
            else "Tap RFID card on Pico RC522 to write '$payloadText'...",
            Toast.LENGTH_LONG
        ).show()

        scope.launch {
            val api = ApiClient.getService(context)
            val job = runCatching {
                api.createRfidJob(RfidHardwareJobRequest(command, payloadText, 4))
            }.getOrElse {
                Toast.makeText(context, "Failed to queue job: ${it.localizedMessage}", Toast.LENGTH_LONG).show()
                return@launch
            }

            repeat(15) {
                delay(1200L)
                val poll = runCatching { api.getRfidJob(job.id) }.getOrNull() ?: return@repeat
                if (poll.status == "completed") {
                    val uid = poll.resultUid.orEmpty()
                    val data = poll.resultData.orEmpty()
                    MaterialAlertDialogBuilder(context)
                        .setTitle("Pico RC522 ${command.uppercase()} Complete")
                        .setMessage("UID: $uid\nBlock 4 Data: ${data.ifEmpty { "(empty)" }}\n\n${poll.message}")
                        .setNegativeButton("Close", null)
                        .apply {
                            if (command == "read" && canManage && uid.isNotEmpty()) {
                                setPositiveButton("Add This RFID") { _, _ ->
                                    showRegisterDialog(context, scope, uid, data.ifEmpty { null }, onUpdated)
                                }
                            }
                        }
                        .show()
                    return@launch
                } else if (poll.status == "failed") {
                    Toast.makeText(context, poll.message.ifEmpty { "Hardware job timed out" }, Toast.LENGTH_LONG).show()
                    return@launch
                }
            }
            Toast.makeText(context, "Timed out waiting for Pico W", Toast.LENGTH_LONG).show()
        }
    }

    private fun showTagActions(
        context: Context,
        scope: LifecycleCoroutineScope,
        tag: RfidTag,
        canManage: Boolean,
        onUpdated: (() -> Unit)?
    ) {
        val options = mutableListOf("Tap Entry / Exit (Log & Open Servo)")
        if (canManage) {
            options.add(if (tag.isActive) "Remove Access" else "Give Access")
            options.add("Rewrite Vehicle / Card Data")
            options.add("Remove RFID")
        }

        MaterialAlertDialogBuilder(context)
            .setTitle("${tag.tagUid} • ${tag.vehicleNumber}")
            .setItems(options.toTypedArray()) { _, which ->
                when (options[which]) {
                    "Tap Entry / Exit (Log & Open Servo)" -> {
                        scope.launch {
                            runCatching { ApiClient.getService(context).verifyRfid(VerifyRfidRequest(tag.tagUid)) }
                                .onSuccess { res ->
                                    val prefix = if (res.granted) "SERVO 1 OPEN" else "DENIED"
                                    Toast.makeText(context, "$prefix: ${res.message}", Toast.LENGTH_LONG).show()
                                    onUpdated?.invoke()
                                }
                                .onFailure { err ->
                                    Toast.makeText(context, "Tap failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                                }
                        }
                    }
                    "Remove Access", "Give Access" -> {
                        val revoke = tag.isActive
                        scope.launch {
                            runCatching {
                                ApiClient.getService(context).revokeRfidTag(
                                    tag.id,
                                    RevokeRfidRequest(revoke = revoke, reason = "Updated by Admin")
                                )
                            }.onSuccess {
                                Toast.makeText(
                                    context,
                                    if (revoke) "RFID access removed" else "RFID access granted",
                                    Toast.LENGTH_SHORT
                                ).show()
                                show(context, scope, canManage, onUpdated)
                            }.onFailure { err ->
                                Toast.makeText(context, "Update failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                    "Rewrite Vehicle / Card Data" -> {
                        showRewriteDialog(context, scope, tag, canManage, onUpdated)
                    }
                    "Remove RFID" -> {
                        scope.launch {
                            runCatching { ApiClient.getService(context).deleteRfidTag(tag.id) }
                                .onSuccess {
                                    Toast.makeText(context, "RFID tag removed", Toast.LENGTH_SHORT).show()
                                    show(context, scope, canManage, onUpdated)
                                }
                                .onFailure { err ->
                                    Toast.makeText(context, "Remove failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                                }
                        }
                    }
                }
            }
            .setNegativeButton("Back") { _, _ -> show(context, scope, canManage, onUpdated) }
            .show()
    }

    private fun showRewriteDialog(
        context: Context,
        scope: LifecycleCoroutineScope,
        tag: RfidTag,
        canManage: Boolean,
        onUpdated: (() -> Unit)?
    ) {
        val dp = context.resources.displayMetrics.density
        val box = android.widget.LinearLayout(context).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            setPadding((20 * dp).toInt(), (10 * dp).toInt(), (20 * dp).toInt(), (4 * dp).toInt())
        }
        val et = EditText(context).apply {
            setText(tag.vehicleNumber)
            hint = "New Plate / Data (max 16 chars)"
            isSingleLine = true
            textSize = 14f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(android.graphics.Color.parseColor("#F8FAFC"))
                setStroke((1 * dp).toInt(), android.graphics.Color.parseColor("#CBD5E1"))
                cornerRadius = 10 * dp
            }
        }
        box.addView(et)
        MaterialAlertDialogBuilder(
            context,
            com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog
        )
            .setTitle("Rewrite ${tag.tagUid}")
            .setView(box)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Update DB + Write Card") { _, _ ->
                val newPlate = et.text.toString().trim().uppercase().take(16)
                if (newPlate.isEmpty()) return@setPositiveButton
                scope.launch {
                    runCatching {
                        ApiClient.getService(context).registerRfidTag(
                            RegisterRfidRequest(tag.tagUid, tag.ownerName, newPlate, tag.roleLabel, tag.flatOrDept)
                        )
                    }.onSuccess {
                        runHardwareJob(context, scope, "write", newPlate, canManage, onUpdated)
                    }.onFailure { err ->
                        Toast.makeText(context, "Rewrite failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                    }
                }
            }
            .setNeutralButton("Update DB Only") { _, _ ->
                val newPlate = et.text.toString().trim().uppercase().take(16)
                if (newPlate.isEmpty()) return@setNeutralButton
                scope.launch {
                    runCatching {
                        ApiClient.getService(context).registerRfidTag(
                            RegisterRfidRequest(tag.tagUid, tag.ownerName, newPlate, tag.roleLabel, tag.flatOrDept)
                        )
                    }.onSuccess {
                        Toast.makeText(context, "Updated ${tag.tagUid} -> $newPlate", Toast.LENGTH_SHORT).show()
                        show(context, scope, canManage, onUpdated)
                    }
                }
            }
            .show()
    }

    private fun showRegisterDialog(
        context: Context,
        scope: LifecycleCoroutineScope,
        prefillUid: String? = null,
        prefillPlate: String? = null,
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

        fun styledField(hintText: String, caps: Boolean = false, initial: String? = null): EditText =
            EditText(context).apply {
                hint = hintText
                if (!initial.isNullOrBlank()) setText(initial)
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

        val etUid = styledField("RFID Tag UID (e.g. A1B2C3D4) *", caps = true, initial = prefillUid)
        val etOwner = styledField("Owner Full Name *")
        val etPlate = styledField("Vehicle Plate (e.g. TN01AB1234) *", caps = true, initial = prefillPlate)
        val etFlat = styledField("Flat / Dept (optional)")
        val spRole = Spinner(context).apply {
            adapter = ArrayAdapter(
                context,
                android.R.layout.simple_spinner_dropdown_item,
                listOf("Parent", "Faculty", "Staff", "VIP")
            )
            setBackgroundResource(R.drawable.bg_input_field)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                fieldH
            )
        }
        layout.addView(etUid)
        layout.addView(etOwner)
        layout.addView(etPlate)
        layout.addView(etFlat)
        layout.addView(spRole)
        val scroll = android.widget.ScrollView(context).apply { addView(layout) }

        MaterialAlertDialogBuilder(
            context,
            com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog
        )
            .setTitle("Add RFID Tag")
            .setView(scroll)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Add RFID") { _, _ ->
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
                        Toast.makeText(context, "RFID tag $uid added!", Toast.LENGTH_SHORT).show()
                        show(context, scope, true, onUpdated)
                    }.onFailure { err ->
                        Toast.makeText(context, "Failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                    }
                }
            }
            .show()
    }
}
