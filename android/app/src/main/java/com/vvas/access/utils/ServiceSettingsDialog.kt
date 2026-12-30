package com.vvas.access.utils

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.lifecycle.LifecycleCoroutineScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.vvas.access.R
import com.vvas.access.data.storage.SessionManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object ServiceSettingsDialog {

    private data class ModeOption(val id: String, val label: String)

    private val backendModes = listOf(
        ModeOption("auto", "Auto (Vercel 24/7)"),
        ModeOption("vercel", "Vercel Serverless (24/7)"),
        ModeOption("railway", "Railway Cloud"),
        ModeOption("aws", "AWS EC2"),
        ModeOption("mac", "Local Mac (LAN)"),
        ModeOption("custom", "Custom URL")
    )

    private val plateModes = listOf(
        ModeOption("auto", "Auto (EC2 -> HF)"),
        ModeOption("aws", "AWS EC2"),
        ModeOption("mac", "Local Mac (LAN)"),
        ModeOption("hf", "Hugging Face Space"),
        ModeOption("custom", "Custom URL")
    )

    private const val HF_URL = "https://varun-77-vvas-plate-reader.hf.space/api/v1/plates"
    private const val EC2_DEFAULT_BACKEND_HOST = "api.fluffywoofminion.shop"
    private const val EC2_DEFAULT_HOST = "anpr.fluffywoofminion.shop"

    private val ipv4PortRegex = Regex("^(\\d{1,3}(?:\\.\\d{1,3}){3})(?::(\\d{1,5}))?$")
    private val hostPortRegex = Regex("^[a-zA-Z0-9.-]+(?::(\\d{1,5}))?$")

    private fun isValidIpv4(ip: String): Boolean {
        val parts = ip.split(".")
        if (parts.size != 4) return false
        return parts.all { p ->
            val n = p.toIntOrNull() ?: return@all false
            n in 0..255
        }
    }

    private fun isValidPort(portStr: String?): Boolean {
        if (portStr.isNullOrBlank()) return true
        val n = portStr.toIntOrNull() ?: return false
        return n in 1..65535
    }

    private data class FormatResult(val valid: Boolean, val url: String, val error: String = "")

    private fun formatBackend(mode: String, raw: String): FormatResult {
        val trimmed = raw.trim()
        return when (mode) {
            "auto", "vercel" -> FormatResult(true, SessionManager.DEFAULT_CAMERA_SERVER_URL.trimEnd('/'))
            "railway" -> FormatResult(true, SessionManager.RAILWAY_CAMERA_SERVER_URL.trimEnd('/'))
            "custom" -> {
                if (trimmed.isEmpty()) return FormatResult(false, "", "Enter a full backend URL")
                val cand = if (trimmed.startsWith("http://", true) || trimmed.startsWith("https://", true)) trimmed else "https://$trimmed"
                try {
                    val u = URL(cand)
                    if (u.host.isNullOrBlank()) FormatResult(false, "", "Invalid backend URL")
                    else FormatResult(true, cand.trimEnd('/'))
                } catch (_: Exception) {
                    FormatResult(false, "", "Invalid backend URL format")
                }
            }
            else -> {
                val effective = if (trimmed.isEmpty() && mode == "aws") EC2_DEFAULT_BACKEND_HOST else trimmed
                if (effective.isEmpty()) {
                    return FormatResult(false, "", "Enter Mac LAN IP (e.g. 192.168.1.15)")
                }
                val stripped = effective.replace(Regex("^https?://", RegexOption.IGNORE_CASE), "").substringBefore("/")
                val ipMatch = ipv4PortRegex.matchEntire(stripped)
                if (ipMatch != null) {
                    val ip = ipMatch.groupValues[1]
                    val port = ipMatch.groupValues[2]
                    if (!isValidIpv4(ip) || !isValidPort(port)) {
                        return FormatResult(false, "", "Invalid IPv4 or port (e.g. 192.168.1.15:8000)")
                    }
                    return FormatResult(true, "http://$ip:${port.ifBlank { "8000" }}")
                }
                if (stripped.startsWith("localhost", ignoreCase = true)) {
                    val port = stripped.substringAfter(":", "")
                    if (!isValidPort(port)) return FormatResult(false, "", "Invalid localhost port")
                    return FormatResult(true, "http://localhost:${port.ifBlank { "8000" }}")
                }
                if (effective.startsWith("http://", true) || effective.startsWith("https://", true) || (hostPortRegex.matches(stripped) && stripped.contains("."))) {
                    val cand = if (effective.startsWith("http://", true) || effective.startsWith("https://", true)) effective else "https://$stripped"
                    return FormatResult(true, cand.trimEnd('/'))
                }
                FormatResult(false, "", "Enter a valid IPv4 (e.g. 192.168.1.15) or domain")
            }
        }
    }

    private fun formatPlateReader(mode: String, raw: String): FormatResult {
        val trimmed = raw.trim()
        fun appendPlates(base: String): String {
            val clean = base.trimEnd('/')
            return if (clean.contains("/api/")) clean else "$clean/api/v1/plates"
        }

        return when (mode) {
            "auto" -> FormatResult(true, "")
            "hf" -> FormatResult(true, HF_URL)
            "custom" -> {
                if (trimmed.isEmpty()) return FormatResult(false, "", "Enter Plate Reader URL")
                val cand = if (trimmed.startsWith("http://", true) || trimmed.startsWith("https://", true)) trimmed else "http://$trimmed"
                try {
                    val u = URL(cand)
                    if (u.host.isNullOrBlank()) FormatResult(false, "", "Invalid Plate Reader URL")
                    else FormatResult(true, appendPlates(cand))
                } catch (_: Exception) {
                    FormatResult(false, "", "Invalid URL format")
                }
            }
            else -> {
                val effective = if (trimmed.isEmpty() && mode == "aws") EC2_DEFAULT_HOST else trimmed
                if (effective.isEmpty()) {
                    return FormatResult(false, "", "Enter Mac LAN IP (e.g. 192.168.1.15)")
                }
                val stripped = effective.replace(Regex("^https?://", RegexOption.IGNORE_CASE), "").substringBefore("/")
                val ipMatch = ipv4PortRegex.matchEntire(stripped)
                if (ipMatch != null) {
                    val ip = ipMatch.groupValues[1]
                    val port = ipMatch.groupValues[2]
                    if (!isValidIpv4(ip) || !isValidPort(port)) {
                        return FormatResult(false, "", "Invalid IPv4 or port (e.g. 192.168.1.15)")
                    }
                    val portSuffix = when {
                        port.isNotBlank() -> ":$port"
                        mode == "mac" -> ":7860"
                        else -> ""
                    }
                    return FormatResult(true, "http://$ip$portSuffix/api/v1/plates")
                }
                if (stripped.startsWith("localhost", ignoreCase = true)) {
                    val port = stripped.substringAfter(":", "")
                    if (!isValidPort(port)) return FormatResult(false, "", "Invalid localhost port")
                    return FormatResult(true, "http://localhost:${port.ifBlank { "7860" }}/api/v1/plates")
                }
                if (effective.startsWith("http://", true) || effective.startsWith("https://", true) || (hostPortRegex.matches(stripped) && stripped.contains("."))) {
                    val cand = if (effective.startsWith("http://", true) || effective.startsWith("https://", true)) effective else "https://$stripped"
                    return FormatResult(true, appendPlates(cand))
                }
                FormatResult(false, "", "Enter a valid IPv4 (e.g. 192.168.1.15) or domain")
            }
        }
    }

    fun show(
        context: Context,
        scope: LifecycleCoroutineScope,
        onSaved: (() -> Unit)? = null
    ) {
        val session = SessionManager(context)
        val dp = context.resources.displayMetrics.density
        val padH = (20 * dp).toInt()
        val padV = (12 * dp).toInt()
        val gap = (8 * dp).toInt()
        val fieldH = (44 * dp).toInt()

        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            setPadding(padH, padV, padH, padV / 2)
        }

        fun sectionTitle(text: String) = TextView(context).apply {
            this.text = text
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            setPadding(0, (6 * dp).toInt(), 0, (4 * dp).toInt())
        }

        fun styledSpinner(items: List<String>, selectedIndex: Int) = Spinner(context).apply {
            adapter = ArrayAdapter(context, android.R.layout.simple_spinner_dropdown_item, items)
            setSelection(selectedIndex.coerceAtLeast(0))
            setBackgroundResource(R.drawable.bg_input_field)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, fieldH).apply {
                bottomMargin = gap
            }
        }

        fun styledInput(hintText: String, initial: String) = EditText(context).apply {
            hint = hintText
            setText(initial)
            setHintTextColor(Color.parseColor("#94A3B8"))
            setTextColor(Color.parseColor("#0F172A"))
            textSize = 14f
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setBackgroundResource(R.drawable.bg_input_field)
            setPadding((12 * dp).toInt(), 0, (12 * dp).toInt(), 0)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, fieldH).apply {
                bottomMargin = gap / 2
            }
        }

        fun previewText() = TextView(context).apply {
            textSize = 11.5f
            setTextColor(Color.parseColor("#475569"))
            setPadding(0, 0, 0, gap)
        }

        // 1. Backend API Section
        root.addView(sectionTitle("Backend API Service"))
        val spBackend = styledSpinner(
            backendModes.map { it.label },
            backendModes.indexOfFirst { it.id == session.backendMode }
        )
        val etBackendHost = styledInput("Mac / EC2 IP (e.g. 192.168.1.15)", session.backendHost)
        val tvBackendPreview = previewText()
        root.addView(spBackend)
        root.addView(etBackendHost)
        root.addView(tvBackendPreview)

        // 2. Plate Reader (ANPR) Section
        root.addView(sectionTitle("Plate Reader (ANPR) Service"))
        val spPlate = styledSpinner(
            plateModes.map { it.label },
            plateModes.indexOfFirst { it.id == session.plateReaderMode }
        )
        val etPlateHost = styledInput("Mac / EC2 IP or domain", session.plateReaderHost)
        val tvPlatePreview = previewText()
        root.addView(spPlate)
        root.addView(etPlateHost)
        root.addView(tvPlatePreview)

        val tvError = TextView(context).apply {
            textSize = 12f
            setTextColor(Color.parseColor("#B91C1C"))
            visibility = View.GONE
            setPadding(0, 0, 0, gap / 2)
        }
        root.addView(tvError)

        fun refreshPreviews() {
            val bMode = backendModes[spBackend.selectedItemPosition].id
            etBackendHost.visibility = if (bMode in listOf("aws", "mac", "custom")) View.VISIBLE else View.GONE
            etBackendHost.hint = when (bMode) {
                "mac" -> "Mac LAN IP (e.g. 192.168.1.15)"
                "aws" -> "EC2 domain or IP (blank = api.fluffywoofminion.shop)"
                else -> "Full Backend URL (https://...)"
            }
            val bRes = formatBackend(bMode, etBackendHost.text.toString())
            tvBackendPreview.text = if (bRes.valid) "Endpoint: ${bRes.url}" else bRes.error
            tvBackendPreview.setTextColor(Color.parseColor(if (bRes.valid) "#475569" else "#B91C1C"))

            val pMode = plateModes[spPlate.selectedItemPosition].id
            etPlateHost.visibility = if (pMode in listOf("aws", "mac", "custom")) View.VISIBLE else View.GONE
            etPlateHost.hint = when (pMode) {
                "mac" -> "Mac LAN IP (e.g. 192.168.1.15)"
                "aws" -> "EC2 IP or domain (blank = anpr.fluffywoofminion.shop)"
                else -> "Full Plate Reader URL"
            }
            val pRes = formatPlateReader(pMode, etPlateHost.text.toString())
            tvPlatePreview.text = when {
                !pRes.valid -> pRes.error
                pMode == "auto" -> "Endpoint: Auto (Backend EC2 -> Hugging Face)"
                else -> "Endpoint: ${pRes.url}"
            }
            tvPlatePreview.setTextColor(Color.parseColor(if (pRes.valid) "#475569" else "#B91C1C"))
        }

        val itemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, pos: Int, id: Long) {
                tvError.visibility = View.GONE
                refreshPreviews()
            }
            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }
        spBackend.onItemSelectedListener = itemSelectedListener
        spPlate.onItemSelectedListener = itemSelectedListener

        val watcher = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                tvError.visibility = View.GONE
                refreshPreviews()
            }
        }
        etBackendHost.addTextChangedListener(watcher)
        etPlateHost.addTextChangedListener(watcher)
        refreshPreviews()

        // Sync shared settings from Supabase on open
        scope.launch(Dispatchers.IO) {
            try {
                val rpcUrl = "${com.vvas.access.data.api.SupabaseConfig.SUPABASE_URL.trimEnd('/')}/rest/v1/rpc/vvas_get_service_settings"
                val conn = (URL(rpcUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 4000
                    readTimeout = 4000
                    doOutput = true
                    setRequestProperty("apikey", com.vvas.access.data.api.SupabaseConfig.SUPABASE_ANON_KEY)
                    setRequestProperty("Authorization", "Bearer ${com.vvas.access.data.api.SupabaseConfig.SUPABASE_ANON_KEY}")
                    setRequestProperty("Content-Type", "application/json")
                }
                conn.outputStream.use { it.write("{}".toByteArray()) }
                if (conn.responseCode in 200..299) {
                    val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                    val bMode = json.optString("backend_mode", "auto").ifBlank { "auto" }
                    val bUrl = json.optString("backend_url", "")
                    val pMode = json.optString("plate_reader_mode", "auto").ifBlank { "auto" }
                    val pUrl = json.optString("plate_reader_url", "")
                    root.post {
                        val bIdx = backendModes.indexOfFirst { it.id == bMode }
                        if (bIdx >= 0) spBackend.setSelection(bIdx)
                        if (bUrl.isNotBlank()) etBackendHost.setText(bUrl)
                        val pIdx = plateModes.indexOfFirst { it.id == pMode }
                        if (pIdx >= 0) spPlate.setSelection(pIdx)
                        if (pUrl.isNotBlank()) etPlateHost.setText(pUrl)
                        refreshPreviews()
                    }
                }
                conn.disconnect()
            } catch (_: Exception) {
                // Keep local session defaults
            }
        }

        val scroll = ScrollView(context).apply { addView(root) }
        val dialog = MaterialAlertDialogBuilder(
            context,
            com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog
        )
            .setTitle("Guard Service Settings")
            .setView(scroll)
            .setNegativeButton("Cancel", null)
            .setNeutralButton("Reset Auto", null)
            .setPositiveButton("Save & Apply", null)
            .create()

        dialog.setOnShowListener {
            val maxW = minOf((context.resources.displayMetrics.widthPixels * 0.92f).toInt(), (440 * dp).toInt())
            dialog.window?.setLayout(maxW, ViewGroup.LayoutParams.WRAP_CONTENT)
            dialog.window?.setBackgroundDrawable(GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = 18 * dp
            })

            dialog.getButton(android.app.AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                session.backendMode = "auto"
                session.backendHost = ""
                session.cameraServerUrl = SessionManager.DEFAULT_CAMERA_SERVER_URL
                session.plateReaderMode = "auto"
                session.plateReaderHost = ""
                session.plateReaderUrl = ""
                scope.launch(Dispatchers.IO) {
                    try {
                        val rpcUrl = "${com.vvas.access.data.api.SupabaseConfig.SUPABASE_URL.trimEnd('/')}/rest/v1/rpc/vvas_set_service_settings"
                        val conn = (URL(rpcUrl).openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"
                            connectTimeout = 4000
                            readTimeout = 4000
                            doOutput = true
                            setRequestProperty("apikey", com.vvas.access.data.api.SupabaseConfig.SUPABASE_ANON_KEY)
                            setRequestProperty("Authorization", "Bearer ${com.vvas.access.data.api.SupabaseConfig.SUPABASE_ANON_KEY}")
                            setRequestProperty("Content-Type", "application/json")
                        }
                        val body = JSONObject().apply {
                            put("p_backend_mode", "auto")
                            put("p_backend_url", "")
                            put("p_plate_reader_mode", "auto")
                            put("p_plate_reader_url", "")
                        }.toString()
                        conn.outputStream.use { it.write(body.toByteArray()) }
                        conn.responseCode
                        conn.disconnect()
                    } catch (_: Exception) {}
                }
                Toast.makeText(context, "Reset services to Auto", Toast.LENGTH_SHORT).show()
                onSaved?.invoke()
                dialog.dismiss()
            }

            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val bMode = backendModes[spBackend.selectedItemPosition].id
                val bRes = formatBackend(bMode, etBackendHost.text.toString())
                if (!bRes.valid) {
                    tvError.text = bRes.error
                    tvError.visibility = View.VISIBLE
                    return@setOnClickListener
                }

                val pMode = plateModes[spPlate.selectedItemPosition].id
                val pRes = formatPlateReader(pMode, etPlateHost.text.toString())
                if (!pRes.valid) {
                    tvError.text = pRes.error
                    tvError.visibility = View.VISIBLE
                    return@setOnClickListener
                }

                session.backendMode = bMode
                session.backendHost = etBackendHost.text.toString().trim()
                session.cameraServerUrl = bRes.url
                session.plateReaderMode = pMode
                session.plateReaderHost = etPlateHost.text.toString().trim()
                session.plateReaderUrl = pRes.url

                scope.launch(Dispatchers.IO) {
                    try {
                        val rpcUrl = "${com.vvas.access.data.api.SupabaseConfig.SUPABASE_URL.trimEnd('/')}/rest/v1/rpc/vvas_set_service_settings"
                        val sConn = (URL(rpcUrl).openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"
                            connectTimeout = 4000
                            readTimeout = 4000
                            doOutput = true
                            setRequestProperty("apikey", com.vvas.access.data.api.SupabaseConfig.SUPABASE_ANON_KEY)
                            setRequestProperty("Authorization", "Bearer ${com.vvas.access.data.api.SupabaseConfig.SUPABASE_ANON_KEY}")
                            setRequestProperty("Content-Type", "application/json")
                        }
                        val sBody = JSONObject().apply {
                            put("p_backend_mode", bMode)
                            put("p_backend_url", bRes.url)
                            put("p_plate_reader_mode", pMode)
                            put("p_plate_reader_url", pRes.url)
                            session.currentUser?.id?.let { put("p_user_id", it) }
                        }.toString()
                        sConn.outputStream.use { it.write(sBody.toByteArray()) }
                        sConn.responseCode
                        sConn.disconnect()
                    } catch (_: Exception) {}

                    try {
                        val endpoint = "${bRes.url.trimEnd('/')}/api/anpr/service-config"
                        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"
                            connectTimeout = 4000
                            readTimeout = 4000
                            doOutput = true
                            setRequestProperty("Content-Type", "application/json")
                        }
                        val body = JSONObject().apply {
                            put("backend_mode", bMode)
                            put("backend_url", bRes.url)
                            put("plate_reader_mode", pMode)
                            put("plate_reader_url", pRes.url)
                        }.toString()
                        conn.outputStream.use { it.write(body.toByteArray()) }
                        conn.responseCode
                        conn.disconnect()
                    } catch (_: Exception) {
                        // Local prefs still send X-Plate-Reader-* headers on every call
                    }
                }

                Toast.makeText(context, "Service settings saved", Toast.LENGTH_SHORT).show()
                onSaved?.invoke()
                dialog.dismiss()
            }
        }
        dialog.show()
    }
}
