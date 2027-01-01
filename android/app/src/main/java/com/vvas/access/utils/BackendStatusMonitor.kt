package com.vvas.access.utils

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.vvas.access.R
import com.vvas.access.data.api.SupabaseConfig
import com.vvas.access.data.storage.SessionManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Periodically checks device connectivity + live Supabase, Railway Backend,
 * EC2 ANPR Primary, HF Backup, and Pico Bridge status in parallel, updating the
 * header pill and supporting live in-dialog Refresh / Wake checks.
 */
class BackendStatusMonitor(
    private val statusView: TextView,
    private val intervalMs: Long = 15_000L
) {
    data class HealthSnapshot(
        val internet: Boolean = false,
        val dbActive: Boolean = false,
        val backendActive: Boolean = false,
        val ec2Configured: Boolean = true,
        val ec2Ready: Boolean = false,
        val ec2LatencyMs: Int? = null,
        val hfConfigured: Boolean = true,
        val hfReady: Boolean = false,
        val hfLatencyMs: Int? = null,
        val activeEngine: String = "checking",
        val picoConnected: Boolean = false,
        val lastCheckedText: String = ""
    )

    private data class ServiceRow(
        val name: String,
        val stateLabel: String,
        val toneColor: String
    )

    private data class RowViews(
        val tvName: TextView,
        val tvState: TextView
    )

    private val handler = Handler(Looper.getMainLooper())
    private val probePool = Executors.newFixedThreadPool(3)
    private val coordinator = Executors.newCachedThreadPool()
    private val checkInFlight = AtomicBoolean(false)
    private val checkGeneration = AtomicLong(0L)
    private var running = false

    @Volatile
    private var latest = HealthSnapshot()

    // Live references to currently open System Health dialog for in-place refresh/wake
    private var activeDialog: AlertDialog? = null
    private var dialogTitleView: TextView? = null
    private var dialogSubView: TextView? = null
    private var dialogRows: List<RowViews> = emptyList()
    private var dialogPositiveBtn: Button? = null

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
            checkNow(wake = false)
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

    fun shutdown() {
        stop()
        probePool.shutdownNow()
        coordinator.shutdownNow()
    }

    fun checkNow(wake: Boolean = false) {
        val ctx = statusView.context
        if (!isInternetAvailable(ctx)) {
            latest = HealthSnapshot(
                internet = false,
                activeEngine = "none",
                lastCheckedText = nowTime()
            )
            handler.post {
                applyPill(latest)
                refreshOpenDialogViews(latest, checking = false)
            }
            return
        }

        if (!wake && checkInFlight.get()) return
        checkInFlight.set(true)
        val gen = checkGeneration.incrementAndGet()

        val session = SessionManager(ctx)
        val baseUrl = session.serverUrl.trimEnd('/')
        val camUrl = session.cameraServerUrl.trimEnd('/')
        val isSupabase = baseUrl.contains("supabase.co")

        val connTimeout = if (wake) 8000 else 5000
        val netReadTimeout = if (wake) 14000 else 8000
        val netPath = if (wake) "$camUrl/api/anpr/network-info?wake=true" else "$camUrl/api/anpr/network-info"

        coordinator.execute {
            try {
                var dbOk = false
                var apiOk = false
                var ec2Cfg = true
                var ec2Ok = false
                var ec2Lat: Int? = null
                var hfCfg = true
                var hfOk = false
                var hfLat: Int? = null
                var engine = "none"
                var picoOk = false

                val latch = CountDownLatch(3)

                probePool.execute {
                    try {
                        val targetUrl = if (isSupabase) "$baseUrl/rest/v1/rpc/vvas_api_get_stats" else "$baseUrl/"
                        val conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                            requestMethod = if (isSupabase) "POST" else "GET"
                            connectTimeout = 5000
                            readTimeout = 6000
                            if (isSupabase) {
                                doOutput = true
                                setRequestProperty("apikey", SupabaseConfig.SUPABASE_ANON_KEY)
                                setRequestProperty("Authorization", "Bearer ${SupabaseConfig.SUPABASE_ANON_KEY}")
                                setRequestProperty("Content-Type", "application/json")
                                outputStream.use { it.write("{}".toByteArray()) }
                            }
                        }
                        dbOk = conn.responseCode in 200..299
                        conn.disconnect()
                    } catch (_: Exception) {
                    } finally {
                        latch.countDown()
                    }
                }

                probePool.execute {
                    try {
                        val conn = (URL(netPath).openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"
                            connectTimeout = connTimeout
                            readTimeout = netReadTimeout
                            if (session.plateReaderMode != "auto") {
                                setRequestProperty("X-Plate-Reader-Mode", session.plateReaderMode)
                                if (session.plateReaderUrl.isNotBlank()) {
                                    setRequestProperty("X-Plate-Reader-Url", session.plateReaderUrl)
                                }
                            }
                        }
                        if (conn.responseCode in 200..299) {
                            val body = conn.inputStream.bufferedReader().use { it.readText() }
                            val obj = JSONObject(body)
                            apiOk = true
                            val legacyReachable = obj.optBoolean("plate_reader_reachable", false)
                            ec2Cfg = obj.optBoolean("ec2_configured", true)
                            hfCfg = obj.optBoolean("hf_configured", true)
                            ec2Ok = obj.optBoolean("ec2_reachable", legacyReachable)
                            hfOk = obj.optBoolean("hf_reachable", false)
                            ec2Lat = if (obj.has("ec2_latency_ms") && !obj.isNull("ec2_latency_ms")) obj.optInt("ec2_latency_ms") else null
                            hfLat = if (obj.has("hf_latency_ms") && !obj.isNull("hf_latency_ms")) obj.optInt("hf_latency_ms") else null
                            engine = obj.optString(
                                "active_anpr_engine",
                                if (ec2Ok) "ec2" else if (hfOk) "hf_fallback" else "none"
                            )
                        }
                        conn.disconnect()
                    } catch (_: Exception) {
                    } finally {
                        latch.countDown()
                    }
                }

                probePool.execute {
                    try {
                        val conn = (URL("$camUrl/api/anpr/ultrasonic-status").openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"
                            connectTimeout = 4500
                            readTimeout = 5500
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
                    } finally {
                        latch.countDown()
                    }
                }

                latch.await((netReadTimeout + 2000).toLong(), TimeUnit.MILLISECONDS)

                if (gen != checkGeneration.get()) return@execute

                val snap = HealthSnapshot(
                    internet = true,
                    dbActive = dbOk,
                    backendActive = apiOk,
                    ec2Configured = ec2Cfg,
                    ec2Ready = ec2Ok,
                    ec2LatencyMs = ec2Lat,
                    hfConfigured = hfCfg,
                    hfReady = hfOk,
                    hfLatencyMs = hfLat,
                    activeEngine = engine,
                    picoConnected = picoOk,
                    lastCheckedText = nowTime()
                )
                latest = snap

                handler.post {
                    if (!isInternetAvailable(ctx)) {
                        val offlineSnap = snap.copy(internet = false, activeEngine = "none")
                        applyPill(offlineSnap)
                        refreshOpenDialogViews(offlineSnap, checking = false)
                    } else {
                        applyPill(snap)
                        refreshOpenDialogViews(snap, checking = false)
                    }
                }
            } finally {
                if (gen == checkGeneration.get()) {
                    checkInFlight.set(false)
                }
            }
        }
    }

    private fun nowTime(): String =
        SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())

    private fun buildServiceRows(snap: HealthSnapshot): List<ServiceRow> {
        val ec2Label = when {
            !snap.ec2Configured -> "Not Configured"
            snap.ec2Ready -> "Active${snap.ec2LatencyMs?.let { " (${it}ms)" } ?: ""}"
            else -> "Paused / Off"
        }
        val ec2Tone = when {
            snap.ec2Ready -> "#059669"
            snap.hfReady -> "#D97706"
            else -> "#DC2626"
        }

        val hfLabel = when {
            !snap.hfConfigured -> "Not Configured"
            snap.hfReady && snap.ec2Ready -> "Standby${snap.hfLatencyMs?.let { " (${it}ms)" } ?: ""}"
            snap.hfReady -> "Active Fallback${snap.hfLatencyMs?.let { " (${it}ms)" } ?: ""}"
            else -> "Sleeping / Offline"
        }
        val hfTone = if (snap.hfReady) "#059669" else "#DC2626"

        return listOf(
            ServiceRow(
                "Supabase DB",
                if (snap.dbActive) "Active" else "Offline",
                if (snap.dbActive) "#059669" else "#DC2626"
            ),
            ServiceRow(
                "Backend API",
                if (snap.backendActive) "Active" else "Offline",
                if (snap.backendActive) "#059669" else "#DC2626"
            ),
            ServiceRow("ANPR Primary (AWS EC2)", ec2Label, ec2Tone),
            ServiceRow("ANPR Backup (HF Space)", hfLabel, hfTone),
            ServiceRow(
                "Pico Hardware Bridge",
                if (snap.picoConnected) "Connected" else "Idle / Disconnected",
                if (snap.picoConnected) "#059669" else "#D97706"
            )
        )
    }

    private fun onlineCount(snap: HealthSnapshot): Int {
        return listOf(
            snap.dbActive,
            snap.backendActive,
            snap.ec2Ready,
            snap.hfReady,
            snap.picoConnected
        ).count { it }
    }

    private fun engineSubtitle(snap: HealthSnapshot): String {
        val engineText = when {
            !snap.internet -> "No Internet Connection"
            snap.activeEngine == "ec2" -> "Active Engine: AWS EC2"
            snap.activeEngine == "hf_fallback" -> "Active Engine: HF Backup (EC2 Off)"
            snap.backendActive -> "No Cloud ANPR Engine Online"
            else -> "Backend Unreachable"
        }
        return if (snap.lastCheckedText.isNotEmpty()) {
            "$engineText • Checked ${snap.lastCheckedText}"
        } else {
            engineText
        }
    }

    private fun applyPill(snap: HealthSnapshot) {
        if (!snap.internet) {
            statusView.text = "● No Internet"
            statusView.setTextColor(Color.parseColor("#FCD34D"))
            return
        }
        val count = onlineCount(snap)
        val anyAnpr = snap.ec2Ready || snap.hfReady
        statusView.text = "● $count/5 Online"
        when {
            snap.dbActive && snap.backendActive && snap.ec2Ready ->
                statusView.setTextColor(Color.parseColor("#86EFAC"))
            snap.dbActive && snap.backendActive && anyAnpr ->
                statusView.setTextColor(Color.parseColor("#FDE68A"))
            snap.dbActive || snap.backendActive ->
                statusView.setTextColor(Color.parseColor("#FDE68A"))
            else ->
                statusView.setTextColor(Color.parseColor("#FCA5A5"))
        }
    }

    private fun refreshOpenDialogViews(snap: HealthSnapshot, checking: Boolean) {
        val dlg = activeDialog ?: return
        if (!dlg.isShowing) return
        val count = onlineCount(snap)
        dialogTitleView?.text = "System Health ($count/5 Online)"
        dialogSubView?.text = if (checking) {
            "Checking & waking cloud services..."
        } else {
            engineSubtitle(snap)
        }
        val rows = buildServiceRows(snap)
        dialogRows.forEachIndexed { idx, rv ->
            val r = rows.getOrNull(idx) ?: return@forEachIndexed
            val dotHex = if (checking) "#64748B" else r.toneColor
            val labelText = "● ${r.name}"
            val span = SpannableString(labelText).apply {
                setSpan(
                    ForegroundColorSpan(Color.parseColor(dotHex)),
                    0,
                    1,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
            }
            rv.tvName.text = span
            rv.tvState.text = if (checking) "Checking..." else r.stateLabel
            rv.tvState.setTextColor(Color.parseColor(dotHex))
        }
        dialogPositiveBtn?.apply {
            isEnabled = !checking
            text = if (checking) "Waking..." else "Refresh / Wake"
        }
    }

    private fun showHealthDialog() {
        val ctx = statusView.context
        val dp = ctx.resources.displayMetrics.density
        val snap = latest

        val root = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((20 * dp).toInt(), (18 * dp).toInt(), (20 * dp).toInt(), (8 * dp).toInt())
        }

        val title = TextView(ctx).apply {
            text = "System Health (${onlineCount(snap)}/5 Online)"
            textSize = 16f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
        }
        root.addView(title)

        val subtitle = TextView(ctx).apply {
            text = engineSubtitle(snap)
            textSize = 11.5f
            setTextColor(Color.parseColor("#64748B"))
            setPadding(0, (2 * dp).toInt(), 0, (10 * dp).toInt())
        }
        root.addView(subtitle)

        val rows = buildServiceRows(snap)
        val createdRowViews = mutableListOf<RowViews>()

        for (item in rows) {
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
                textSize = 12f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#0F172A"))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            val tvState = TextView(ctx).apply {
                textSize = 11f
                setTypeface(typeface, Typeface.BOLD)
            }
            row.addView(tvName)
            row.addView(tvState)
            root.addView(row)
            createdRowViews.add(RowViews(tvName, tvState))
        }

        val dlg = MaterialAlertDialogBuilder(
            ctx,
            com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog
        )
            .setView(root)
            .setNegativeButton("Close", null)
            .setPositiveButton("Refresh / Wake", null)
            .create()

        dlg.setOnShowListener {
            dlg.window?.setBackgroundDrawable(GradientDrawable().apply {
                setColor(Color.WHITE)
                setStroke((1 * dp).toInt(), Color.parseColor("#E2E8F0"))
                cornerRadius = 16 * dp
            })
            val posBtn = dlg.getButton(android.app.AlertDialog.BUTTON_POSITIVE)
            posBtn?.apply {
                setTextColor(ContextCompat.getColor(ctx, R.color.primary_crimson))
                setTypeface(typeface, Typeface.BOLD)
                setOnClickListener {
                    statusView.text = "● Waking..."
                    statusView.setTextColor(Color.parseColor("#FDE68A"))
                    refreshOpenDialogViews(latest, checking = true)
                    checkNow(wake = true)
                }
            }
            dlg.getButton(android.app.AlertDialog.BUTTON_NEGATIVE)?.setTextColor(
                Color.parseColor("#64748B")
            )
            activeDialog = dlg
            dialogTitleView = title
            dialogSubView = subtitle
            dialogRows = createdRowViews
            dialogPositiveBtn = posBtn
            refreshOpenDialogViews(latest, checking = checkInFlight.get())
        }

        dlg.setOnDismissListener {
            activeDialog = null
            dialogTitleView = null
            dialogSubView = null
            dialogRows = emptyList()
            dialogPositiveBtn = null
        }

        dlg.show()
    }
}
