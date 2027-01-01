import uuid
from datetime import datetime
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Boolean, Index, Enum as SAEnum
from sqlalchemy.orm import relationship
from database import Base
import enum


# ─── Enums ───
class UserRole(str, enum.Enum):
    admin = "admin"
    resident = "resident"
    guard = "guard"
    camera = "camera"


class PassStatus(str, enum.Enum):
    not_inside = "not_inside"  # Pass Created (Not Inside)
    in_campus = "in_campus"    # Vehicle In Campus
    exited = "exited"          # Vehicle Exited Campus
    expired = "expired"        # Pass Expired
    # Legacy DB values for backward compatibility
    approved = "approved"
    used = "used"
    pending = "pending"




class LogAction(str, enum.Enum):
    entry = "entry"
    exit = "exit"


# ─── User Model ───
class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, nullable=False, index=True)
    email = Column(String(100), unique=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(100), nullable=False)
    role = Column(SAEnum(UserRole), nullable=False, default=UserRole.resident)
    flat_number = Column(String(20), nullable=True, index=True)  # Only for residents
    is_approved = Column(Boolean, nullable=False, default=True)  # Legacy compatibility
    approval_status = Column(String(20), nullable=False, default="approved", index=True)  # 'pending', 'approved', 'rejected'
    rejection_reason = Column(String(255), nullable=True)  # Optional rejection reason from admin
    created_at = Column(DateTime, default=datetime.utcnow, index=True)

    # Relationships
    visitor_passes = relationship("VisitorPass", back_populates="resident", foreign_keys="VisitorPass.resident_id")


# ─── Visitor Pass Model ───
class VisitorPass(Base):
    __tablename__ = "visitor_passes"

    id = Column(Integer, primary_key=True, index=True)
    visitor_name = Column(String(100), nullable=False)
    vehicle_number = Column(String(20), nullable=True, index=True)
    purpose = Column(String(200), nullable=True)
    resident_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    qr_token = Column(String(36), unique=True, nullable=False, default=lambda: str(uuid.uuid4()))
    status = Column(SAEnum(PassStatus), default=PassStatus.approved, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    expires_at = Column(DateTime, nullable=False, index=True)
    qr_image_path = Column(String(255), nullable=True)

    # Relationships
    resident = relationship("User", back_populates="visitor_passes", foreign_keys=[resident_id])
    access_logs = relationship("AccessLog", back_populates="visitor_pass")


# ─── Access Log Model ───
class AccessLog(Base):
    __tablename__ = "access_logs"

    id = Column(Integer, primary_key=True, index=True)
    __table_args__ = (
        Index("ix_access_logs_pass_action_ts", "visitor_pass_id", "action", "timestamp"),
    )

    visitor_pass_id = Column(Integer, ForeignKey("visitor_passes.id"), nullable=True, index=True)
    scanned_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    action = Column(SAEnum(LogAction), nullable=False)
    access_method = Column(String, default="qr")
    timestamp = Column(DateTime, default=datetime.utcnow, index=True)

    # Relationships
    visitor_pass = relationship("VisitorPass", back_populates="access_logs")
    guard = relationship("User", foreign_keys=[scanned_by])

# ─── Hardware API Key Model ───
class HardwareAPIKey(Base):
    __tablename__ = "hardware_api_keys"

    id = Column(Integer, primary_key=True, index=True)
    description = Column(String(100), nullable=False)
    key_hash = Column(String(255), nullable=False, unique=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)

    # Relationships
    admin_user = relationship("User", foreign_keys=[created_by])
