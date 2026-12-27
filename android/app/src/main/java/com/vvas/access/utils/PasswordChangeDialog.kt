package com.vvas.access.utils

import android.content.Context
import android.text.InputType
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleCoroutineScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.vvas.access.R
import com.vvas.access.data.api.ApiClient
import com.vvas.access.data.model.ChangePasswordRequest
import kotlinx.coroutines.launch

/**
 * Shared dialog allowing any logged-in user (Admin, Guard, Resident, GateCam)
 * to update their Supabase account password with clean light-themed styling.
 */
object PasswordChangeDialog {
    fun show(context: Context, scope: LifecycleCoroutineScope) {
        val dp = context.resources.displayMetrics.density
        val padH = (20 * dp).toInt()
        val padV = (12 * dp).toInt()
        val fieldH = (46 * dp).toInt()
        val gap = (10 * dp).toInt()

        val layout = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(android.graphics.Color.WHITE)
            setPadding(padH, padV, padH, padV / 2)
        }

        val subtitle = TextView(context).apply {
            text = "Choose a new password (min 6 chars)."
            textSize = 12f
            setTextColor(android.graphics.Color.parseColor("#475569"))
            setPadding(0, 0, 0, gap)
        }
        layout.addView(subtitle)

        fun styledPwdField(hintText: String): EditText = EditText(context).apply {
            hint = hintText
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setTextColor(android.graphics.Color.parseColor("#0F172A"))
            setHintTextColor(android.graphics.Color.parseColor("#94A3B8"))
            textSize = 14f
            setPadding((14 * dp).toInt(), 0, (14 * dp).toInt(), 0)
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(android.graphics.Color.parseColor("#F8FAFC"))
                setStroke((1 * dp).toInt(), android.graphics.Color.parseColor("#CBD5E1"))
                cornerRadius = 10 * dp
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                fieldH
            ).apply { bottomMargin = gap }
        }

        val etCurrent = styledPwdField("Current Password *")
        val etNew = styledPwdField("New Password (min 6 chars) *")
        val etConfirm = styledPwdField("Confirm New Password *")
        layout.addView(etCurrent)
        layout.addView(etNew)
        layout.addView(etConfirm)

        val scroll = android.widget.ScrollView(context).apply {
            isFillViewport = true
            addView(layout)
        }

        val dialog = MaterialAlertDialogBuilder(
            context,
            com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog
        )
            .setTitle("Change Password")
            .setView(scroll)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Update Password") { _, _ ->
                val current = etCurrent.text.toString()
                val next = etNew.text.toString()
                val confirm = etConfirm.text.toString()
                if (current.isEmpty() || next.length < 6) {
                    Toast.makeText(context, "New password must be at least 6 characters", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                if (next != confirm) {
                    Toast.makeText(context, "New passwords do not match", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                scope.launch {
                    runCatching {
                        ApiClient.getService(context).changePassword(ChangePasswordRequest(current, next))
                    }.onSuccess {
                        Toast.makeText(context, "Password updated successfully!", Toast.LENGTH_SHORT).show()
                    }.onFailure { err ->
                        Toast.makeText(context, "Failed: ${err.localizedMessage}", Toast.LENGTH_LONG).show()
                    }
                }
            }
            .create()

        dialog.setOnShowListener {
            dialog.window?.setBackgroundDrawable(android.graphics.drawable.GradientDrawable().apply {
                setColor(android.graphics.Color.WHITE)
                cornerRadius = 18 * dp
            })
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE)
                .setTextColor(ContextCompat.getColor(context, R.color.primary_crimson))
            dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE)
                .setTextColor(android.graphics.Color.parseColor("#475569"))
        }
        dialog.show()
    }
}
