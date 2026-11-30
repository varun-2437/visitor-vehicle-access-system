package com.vvas.access.utils

import android.content.Context
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.widget.TextView
import com.vvas.access.data.api.SupabaseConfig
import com.vvas.access.data.storage.SessionManager
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Periodically checks device internet connectivity and backend/Supabase health,
 * updating the status TextView with "No Internet", "Active", or "Offline".
 */
class BackendStatusMonitor(
    private val statusView: TextView,
    private val intervalMs: Long = 10_000L
) {
    private val handler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private var running = false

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
            handler.post {
                statusView.text = "● No Internet"
                statusView.setTextColor(Color.parseColor("#FCD34D"))
            }
            return
        }

        val baseUrl = SessionManager(ctx).serverUrl.trimEnd('/')
        val isSupabase = baseUrl.contains("supabase.co")
        executor.execute {
            val isActive = try {
                val targetUrl = if (isSupabase) "$baseUrl/rest/v1/rpc/vvas_api_get_stats" else "$baseUrl/"
                val conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = if (isSupabase) "POST" else "GET"
                    connectTimeout = 3000
                    readTimeout = 3000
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

            val label = if (isSupabase) "Supabase" else "Backend"
            handler.post {
                if (!isInternetAvailable(ctx)) {
                    statusView.text = "● No Internet"
                    statusView.setTextColor(Color.parseColor("#FCD34D"))
                } else if (isActive) {
                    statusView.text = "● $label: Active"
                    statusView.setTextColor(Color.parseColor("#86EFAC"))
                } else {
                    statusView.text = "● $label: Offline"
                    statusView.setTextColor(Color.parseColor("#FCA5A5"))
                }
            }
        }
    }
}
