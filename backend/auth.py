from datetime import datetime, timedelta
from typing import Optional
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from passlib.context import CryptContext
from sqlalchemy.orm import Session
from database import get_db
from models import User
from config import SECRET_KEY, ALGORITHM, ACCESS_TOKEN_EXPIRE_MINUTES

import os
import threading
import time
import bcrypt
import requests as _requests

_supa_session = _requests.Session()
_supa_user_cache_lock = threading.Lock()
_supa_user_cache = {}
_SUPA_CACHE_MAX = 512

# ─── Password Hashing (bcrypt) ───
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# ─── OAuth2 scheme ───
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


def hash_password(password: str) -> str:
    """Hash a plain-text password using bcrypt directly."""
    pwd_bytes = password.encode("utf-8")[:72]
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(pwd_bytes, salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plain-text password against a bcrypt hash."""
    try:
        pwd_bytes = plain_password.encode("utf-8")[:72]
        hash_bytes = hashed_password.encode("utf-8")
        return bcrypt.checkpw(pwd_bytes, hash_bytes)
    except Exception:
        try:
            return pwd_context.verify(plain_password[:72], hashed_password)
        except Exception:
            return False


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """Create a JWT access token."""
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def resolve_supabase_user(request: Request, token: str, cache_ttl: float = 0.0) -> Optional[User]:
    """Resolve a Supabase session header into a User via vvas_me (optionally TTL-cached for high-FPS streams)."""
    if not (token == "vvas-supabase-session" or token.startswith("supabase-")):
        return None
    uid_hdr = request.headers.get("X-VVAS-User-Id")
    if not (uid_hdr and uid_hdr.isdigit()):
        return None
    uid = int(uid_hdr)
    now = time.time() if cache_ttl > 0 else 0.0
    if cache_ttl > 0:
        with _supa_user_cache_lock:
            cached = _supa_user_cache.get(uid)
            if cached and (now - cached[0]) < cache_ttl:
                return cached[1]
    try:
        supa_url = os.getenv("SUPABASE_URL", "https://dvwrtqhwzzwdgfanimnd.supabase.co").rstrip("/")
        supa_key = os.getenv(
            "SUPABASE_ANON_KEY",
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2d3J0cWh3enp3ZGdmYW5pbW5kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2MDcxOTUsImV4cCI6MjExMTE4MzE5NX0.YESpcBuvs-sus1REZCF5VQJzLaYeQo9gl8-aDQvNWag",
        )
        resp = _supa_session.post(
            f"{supa_url}/rest/v1/rpc/vvas_me",
            headers={
                "apikey": supa_key,
                "Authorization": f"Bearer {supa_key}",
                "Content-Type": "application/json",
            },
            json={"p_user_id": uid},
            timeout=5,
        )
        if resp.ok:
            data = resp.json()
            if isinstance(data, dict) and data.get("is_approved") and data.get("role"):
                user = User(
                    id=data.get("id"),
                    username=data.get("username") or f"supa_{uid_hdr}",
                    email=data.get("email") or "",
                    full_name=data.get("full_name") or "User",
                    role=data.get("role"),
                    flat_number=data.get("flat_number"),
                    is_approved=True,
                    approval_status="approved",
                )
                if cache_ttl > 0:
                    now_save = time.time()
                    with _supa_user_cache_lock:
                        if len(_supa_user_cache) >= _SUPA_CACHE_MAX:
                            oldest_key = min(_supa_user_cache, key=lambda k: _supa_user_cache[k][0])
                            _supa_user_cache.pop(oldest_key, None)
                        _supa_user_cache[uid] = (now_save, user)
                return user
    except Exception as err:
        print(f"⚠️ Supabase session verification failed: {err}")
    return None


def get_current_user(request: Request, token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)) -> User:
    """Decode JWT token (or Supabase-mode session header) and return the current user."""
    if token == "vvas-supabase-session" or token.startswith("supabase-"):
        supa_user = resolve_supabase_user(request, token, cache_ttl=30.0)
        if supa_user:
            return supa_user
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid X-VVAS-User-Id session required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired token",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    user = db.query(User).filter(User.username == username).first()
    if user is None:
        raise credentials_exception
    return user


def require_role(*roles: str):
    """Dependency factory that checks if the current user has one of the allowed roles."""
    def role_checker(current_user: User = Depends(get_current_user)):
        if current_user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Required role: {', '.join(roles)}",
            )
        return current_user
    return role_checker

from fastapi import Security, Request
from fastapi.security.api_key import APIKeyHeader
import hashlib
from models import HardwareAPIKey

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)

def get_hardware_or_guard(
    request: Request,
    api_key: Optional[str] = Security(api_key_header),
    db: Session = Depends(get_db)
):
    """
    Allow access if EITHER a valid Hardware API Key is provided
    OR a valid user token (guard/admin) is provided.
    """
    # 1. Try Hardware API Key First
    if api_key:
        key_hash = hashlib.sha256(api_key.encode()).hexdigest()
        hw_key = db.query(HardwareAPIKey).filter(HardwareAPIKey.key_hash == key_hash, HardwareAPIKey.is_active == True).first()
        if hw_key:
            return {"type": "hardware", "id": hw_key.id}
    
    # 2. Fall back to JWT Token
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ")[1]
        try:
            user = get_current_user(request, token, db)
            if user.role in ["guard", "admin"]:
                return {"type": "user", "user": user}
        except HTTPException:
            pass # token invalid
            
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Valid Guard/Admin token or Hardware API Key required",
    )
