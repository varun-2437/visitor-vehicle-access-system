let cachedUserRaw;
let cachedUserObj = null;
let cachedToken = null;
let tokenLoaded = false;

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === "user" || e.key === null) {
      cachedUserRaw = undefined;
      cachedUserObj = null;
    }
    if (e.key === "token" || e.key === null) {
      tokenLoaded = false;
      cachedToken = null;
    }
  });
}

export function getStoredUser() {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("user");
    if (raw === cachedUserRaw) return cachedUserObj;
    cachedUserRaw = raw;
    cachedUserObj = raw ? JSON.parse(raw) : null;
    return cachedUserObj;
  } catch {
    cachedUserRaw = undefined;
    cachedUserObj = null;
    return null;
  }
}

export function setStoredUser(user) {
  if (typeof window === "undefined") return;
  const raw = JSON.stringify(user);
  localStorage.setItem("user", raw);
  cachedUserRaw = raw;
  cachedUserObj = user;
}

export function getStoredToken() {
  if (typeof window === "undefined") return null;
  if (tokenLoaded) return cachedToken;
  cachedToken = localStorage.getItem("token");
  tokenLoaded = true;
  return cachedToken;
}

export function setStoredToken(token) {
  if (typeof window === "undefined") return;
  localStorage.setItem("token", token);
  cachedToken = token;
  tokenLoaded = true;
}

export function clearStoredSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  cachedUserRaw = null;
  cachedUserObj = null;
  cachedToken = null;
  tokenLoaded = true;
}
