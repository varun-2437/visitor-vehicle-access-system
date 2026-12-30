package com.vvas.access.data.storage

import android.content.Context
import android.content.SharedPreferences
import com.google.gson.Gson
import com.vvas.access.data.model.User

class SessionManager(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val gson = Gson()

    companion object {
        private const val PREFS_NAME = "vvas_session_prefs"
        private const val KEY_SERVER_URL = "key_server_url"
        private const val KEY_CAMERA_SERVER_URL = "key_camera_server_url"
        private const val KEY_BACKEND_MODE = "key_backend_mode"
        private const val KEY_BACKEND_HOST = "key_backend_host"
        private const val KEY_PLATE_READER_MODE = "key_plate_reader_mode"
        private const val KEY_PLATE_READER_HOST = "key_plate_reader_host"
        private const val KEY_PLATE_READER_URL = "key_plate_reader_url"
        private const val KEY_AUTH_TOKEN = "key_auth_token"
        private const val KEY_USER_DATA = "key_user_data"
        const val DEFAULT_SERVER_URL = "https://dvwrtqhwzzwdgfanimnd.supabase.co/"
        const val DEFAULT_CAMERA_SERVER_URL = "https://visitor-vehicle-access-system.vercel.app/"
        const val EC2_CAMERA_SERVER_URL = "https://api.fluffywoofminion.shop/"
    }

    var backendMode: String
        get() {
            val m = prefs.getString(KEY_BACKEND_MODE, "auto") ?: "auto"
            if (m == "railway") {
                prefs.edit().putString(KEY_BACKEND_MODE, "auto").apply()
                return "auto"
            }
            return m
        }
        set(value) = prefs.edit().putString(KEY_BACKEND_MODE, value.trim().ifEmpty { "auto" }).apply()

    var backendHost: String
        get() = prefs.getString(KEY_BACKEND_HOST, "") ?: ""
        set(value) = prefs.edit().putString(KEY_BACKEND_HOST, value.trim()).apply()

    var plateReaderMode: String
        get() = prefs.getString(KEY_PLATE_READER_MODE, "auto") ?: "auto"
        set(value) = prefs.edit().putString(KEY_PLATE_READER_MODE, value.trim().ifEmpty { "auto" }).apply()

    var plateReaderHost: String
        get() = prefs.getString(KEY_PLATE_READER_HOST, "") ?: ""
        set(value) = prefs.edit().putString(KEY_PLATE_READER_HOST, value.trim()).apply()

    var plateReaderUrl: String
        get() = prefs.getString(KEY_PLATE_READER_URL, "") ?: ""
        set(value) = prefs.edit().putString(KEY_PLATE_READER_URL, value.trim()).apply()

    var cameraServerUrl: String
        get() {
            var url = prefs.getString(KEY_CAMERA_SERVER_URL, DEFAULT_CAMERA_SERVER_URL) ?: DEFAULT_CAMERA_SERVER_URL
            val trimmed = url.trim()
            val isAutoMode = backendMode == "auto"
            val isStaleLocal = trimmed.contains("up.railway.app") || (isAutoMode && (trimmed.isEmpty() ||
                Regex("^(https?://)?(10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|127\\.|localhost).*").matches(trimmed)))
            if (isStaleLocal) {
                url = DEFAULT_CAMERA_SERVER_URL
                prefs.edit().putString(KEY_CAMERA_SERVER_URL, url).apply()
            }
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                url = "https://$url"
            }
            if (!url.endsWith("/")) {
                url = "$url/"
            }
            return url
        }
        set(value) {
            var formatted = value.trim().ifEmpty { DEFAULT_CAMERA_SERVER_URL }
            if (!formatted.startsWith("http://") && !formatted.startsWith("https://")) {
                formatted = "http://$formatted"
            }
            if (!formatted.endsWith("/")) {
                formatted = "$formatted/"
            }
            prefs.edit().putString(KEY_CAMERA_SERVER_URL, formatted).apply()
        }

    var serverUrl: String
        get() {
            var url = prefs.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                url = "http://$url"
            }
            if (!url.endsWith("/")) {
                url = "$url/"
            }
            return url
        }
        set(value) {
            var formatted = value.trim()
            if (!formatted.startsWith("http://") && !formatted.startsWith("https://")) {
                formatted = "http://$formatted"
            }
            if (!formatted.endsWith("/")) {
                formatted = "$formatted/"
            }
            prefs.edit().putString(KEY_SERVER_URL, formatted).apply()
        }

    var authToken: String?
        get() = prefs.getString(KEY_AUTH_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_AUTH_TOKEN, value).apply()

    var currentUser: User?
        get() {
            val json = prefs.getString(KEY_USER_DATA, null) ?: return null
            return try {
                gson.fromJson(json, User::class.java)
            } catch (e: Exception) {
                null
            }
        }
        set(value) {
            val json = if (value != null) gson.toJson(value) else null
            prefs.edit().putString(KEY_USER_DATA, json).apply()
        }

    val isLoggedIn: Boolean
        get() = !authToken.isNullOrBlank() && currentUser != null

    val userRole: String
        get() = currentUser?.role?.lowercase() ?: ""

    fun clearSession() {
        prefs.edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_USER_DATA)
            .apply()
    }
}
