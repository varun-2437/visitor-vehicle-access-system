package com.vvas.access.utils

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.vvas.access.R
import com.vvas.access.data.api.SupabaseConfig
import com.vvas.access.data.storage.SessionManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Periodically checks device connectivity + live Supabase, Railway Backend,
 * ANPR Model, and Pico Bridge status, updating the header status pill and
 * opening a compact System Health breakdown popup when tapped.
 */
class BackendStatusMonitor(
    private val statusView: TextView,
    private val intervalMs: Long = 10_000L
) {
    data class HealthSnapshot(
        val internet: Boolean = false,
        val dbActive: Boolean = false,
        val backendActive: Boolean = false,
        val anprReady: Boolean = false,
        val picoConnected: Boolean = false
    )

    private val handler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private var running = false
    @Volatile
    private var latest = HealthSnapshot()

    init {
        statusView.isClickable = true
        statusView.isFocusable = true
        statusView.setOnClickListener { showHealthDialog() }
    }

    companion object {
        fun isInternetAvailable(context: Context): Boolean {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return false
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        }
    }

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (!running) return
            checkNow()
            handler.postDelayed(this, intervalMs)
        }
    }

    fun start() {
        if (running) return
        running = true
        handler.post(pollRunnable)
    }

    fun stop() {
        running = false
        handler.removeCallbacks(pollRunnable)
    }

    fun checkNow() {
        val ctx = statusView.context
        if (!isInternetAvailable(ctx)) {
            latest = HealthSnapshot(internet = false)
            handler.post {
                statusView.text = "● No Internet"
                statusView.setTextColor(Color.parseColor("#FCD34D"))
            }
            return
        }

        val session = SessionManager(ctx)
        val baseUrl = session.serverUrl.trimEnd('/')
        val camUrl = session.cameraServerUrl.trimEnd('/')
        val isSupabase = baseUrl.contains("supabase.co")

        executor.execute {
            val dbOk = try {
                val targetUrl = if (isSupabase) "$baseUrl/rest/v1/rpc/vvas_api_get_stats" else "$baseUrl/"
                val conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = if (isSupabase) "POST" else "GET"
                    connectTimeout = 3500
                    readTimeout = 3500
                    if (isSupabase) {
                        doOutput = true
                        setRequestProperty("apikey", SupabaseConfig.SUPABASE_ANON_KEY)
                        setRequestProperty("Authorization", "Bearer ${SupabaseConfig.SUPABASE_ANON_KEY}")
                        setRequestProperty("Content-Type", "application/json")
                        outputStream.use { it.write("{}".toByteArray()) }
                    }
                }
                val code = conn.responseCode
                conn.disconnect()
                code in 200..299
            } catch (_: Exception) {
                false
            }

            var apiOk = false
            var anprOk = false
            try {
                val conn = (URL("$camUrl/api/anpr/network-info").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 3500
                    readTimeout = 4500
                }
                if (conn.responseCode in 200..299) {
                    val body = conn.inputStream.bufferedReader().use { it.readText() }
                    apiOk = true
                    anprOk = JSONObject(body).optBoolean("plate_reader_reachable", false)
                }
                conn.disconnect()
            } catch (_: Exception) {
            }

            var picoOk = false
            if (apiOk) {
                try {
                    val conn = (URL("$camUrl/api/anpr/ultrasonic-status").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 2500
                        readTimeout = 3000
                    }
                    if (conn.responseCode in 200..299) {
                        val body = conn.inputStream.bufferedReader().use { it.readText() }
                        val obj = JSONObject(body)
                        val bridgeSec = if (obj.isNull("bridge_seconds_ago")) 999.0 else obj.optDouble("bridge_seconds_ago", 999.0)
                        val ultraSec = if (obj.isNull("seconds_ago")) 999.0 else obj.optDouble("seconds_ago", 999.0)
                        picoOk = obj.optBoolean("bridge_connected", false) || bridgeSec <= 35.0 || ultraSec <= 35.0
                    }
                    conn.disconnect()
                } catch (_: Exception) {
                }
            }

            val snap = HealthSnapshot(
                internet = true,
                dbActive = dbOk,
                backendActive = apiOk,
                anprReady = anprOk,
                picoConnected = picoOk
            )
            latest = snap

            val count = listOf(dbOk, apiOk, anprOk, picoOk).count { it }
            handler.post {
                if (!isInternetAvailable(ctx)) {
                    statusView.text = "● No Internet"
                    statusView.setTextColor(Color.parseColor("#FCD34D"))
                } else if (dbOk && apiOk && anprOk) {
                    statusView.text = "● $count/4 Online"
                    statusView.setTextColor(Color.parseColor("#86EFAC"))
                } else if (dbOk || apiOk) {
                    statusView.text = "● $count/4 Online"
                    statusView.setTextColor(Color.parseColor("#FDE68A"))
                } else {
                    statusView.text = "● Offline"
                    statusView.setTextColor(Color.parseColor("#FCA5A5"))
                }
            }
        }
    }

    private fun showHealthDialog() {
        val ctx = statusView.context
        val dp = ctx.resources.displayMetrics.density
        val snap = latest
        val online = listOf(snap.dbActive, snap.backendActive, snap.anprReady, snap.picoConnected).count { it }

        val root = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((20 * dp).toInt(), (18 * dp).toInt(), (20 * dp).toInt(), (8 * dp).toInt())
        }

        val title = TextView(ctx).apply {
            text = "System Health ($online/4 Online)"
            textSize = 16f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            setPadding(0, 0, 0, (10 * dp).toInt())
        }
        root.addView(title)

        val rows = listOf(
            Triple("Supabase DB", snap.dbActive, if (snap.dbActive) "Active" else "Offline"),
            Triple("Railway API", snap.backendActive, if (snap.backendActive) "Active" else "Sleeping / Offline"),
            Triple("ANPR Model (YOLO11l+TrOCR)", snap.anprReady, if (snap.anprReady) "Ready" else "Paused / Offline"),
            Triple("Pico Hardware Bridge", snap.picoConnected, if (snap.picoConnected) "Connected" else "Idle / Disconnected")
        )

        for ((name, up, stateLabel) in rows) {
            val row = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding((10 * dp).toInt(), (8 * dp).toInt(), (10 * dp).toInt(), (8 * dp).toInt())
                val lp = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
                lp.bottomMargin = (6 * dp).toInt()
                layoutParams = lp
                background = GradientDrawable().apply {
                    setColor(Color.parseColor("#F8FAFC"))
                    setStroke((1 * dp).toInt(), Color.parseColor("#E2E8F0"))
                    cornerRadius = 8 * dp
                }
            }
            val tvName = TextView(ctx).apply {
                val labelText = "● $name"
                val span = android.text.SpannableString(labelText).apply {
                    setSpan(
                        android.text.style.ForegroundColorSpan(
                            Color.parseColor(if (up) "#10B981" else "#EF4444")
                        ),
                        0,
                        1,
                        android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                    )
                }
                text = span
                textSize = 12.5f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                setTextColor(Color.parseColor("#0F172A"))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            val tvState = TextView(ctx).apply {
                text = stateLabel
                textSize = 11.5f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                setTextColor(Color.parseColor(if (up) "#059669" else "#DC2626"))
            }
            row.addView(tvName)
            row.addView(tvState)
            root.addView(row)
        }

        val dlg = MaterialAlertDialogBuilder(
            ctx,
            com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog
        )
            .setView(root)
            .setNegativeButton("Close", null)
            .setPositiveButton("Refresh / Wake") { _, _ ->
                statusView.text = "● Checking..."
                statusView.setTextColor(Color.parseColor("#FDE68A"))
                checkNow()
            }
            .create()

        dlg.setOnShowListener {
            dlg.window?.setBackgroundDrawable(GradientDrawable().apply {
                setColor(Color.WHITE)
                setStroke((1 * dp).toInt(), Color.parseColor("#E2E8F0"))
                cornerRadius = 16 * dp
            })
            dlg.getButton(android.app.AlertDialog.BUTTON_POSITIVE)?.apply {
                setTextColor(ContextCompat.getColor(ctx, R.color.primary_crimson))
                setTypeface(typeface, android.graphics.Typeface.BOLD)
            }
            dlg.getButton(android.app.AlertDialog.BUTTON_NEGATIVE)?.setTextColor(
                Color.parseColor("#64748B")
            )
        }
        dlg.show()
    }
}
