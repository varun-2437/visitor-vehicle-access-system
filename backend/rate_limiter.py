import time
from collections import defaultdict
from fastapi import Request, HTTPException, status


class RateLimiter:
    """
    In-memory IP rate limiter with periodic stale-entry eviction.
    """
    def __init__(self, max_requests: int = 5, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.attempts = defaultdict(list)
        self._last_prune = time.time()

    def _prune(self, now: float):
        if now - self._last_prune < self.window_seconds:
            return
        self._last_prune = now
        cutoff = now - self.window_seconds
        stale_keys = [ip for ip, ts_list in self.attempts.items() if not ts_list or ts_list[-1] <= cutoff]
        for ip in stale_keys:
            del self.attempts[ip]

    def check_rate_limit(self, request: Request):
        client_ip = request.client.host if request.client else "127.0.0.1"
        now = time.time()
        self._prune(now)

        cutoff = now - self.window_seconds
        recent = [t for t in self.attempts[client_ip] if t > cutoff]
        self.attempts[client_ip] = recent

        if len(recent) >= self.max_requests:
            retry_after = max(1, int(self.window_seconds - (now - recent[0])))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many login attempts. Rate limit exceeded ({self.max_requests} attempts/min). Please try again in {retry_after} seconds.",
                headers={"Retry-After": str(retry_after)},
            )

        recent.append(now)


# Global rate limiter instances (configured for dev & testing)
login_rate_limiter = RateLimiter(max_requests=10, window_seconds=60)
signup_rate_limiter = RateLimiter(max_requests=10, window_seconds=60)
