#!/usr/bin/env python3
"""
NetLab Server
-------------
เซิร์ฟเวอร์สำหรับเว็บจำลองการต่อเครือข่าย NetLab (ใช้แค่ Python standard library ไม่ต้องติดตั้งแพ็กเกจเพิ่ม)

- รับการเชื่อมต่อจากทุก IP ของเครื่อง (IPv4 + IPv6 แบบ dual-stack)
- ไม่ได้กำหนด port ตายตัว: ใช้ port เดิมที่เคยใช้ล่าสุดถ้ายังว่าง ถ้าไม่ว่างจะให้ระบบปฏิบัติการเลือก port ว่างให้อัตโนมัติ
  (กำหนดเองได้ถ้าต้องการ: python server.py 9000  หรือ  python server.py --port 9000  หรือ env NETLAB_PORT / PORT)
- เสิร์ฟไฟล์หน้าเว็บจากโฟลเดอร์ public/
- API บันทึก/โหลดแล็บเก็บไว้ที่ data/labs/*.json และความคืบหน้าผู้เรียนที่ data/learners/*.json

ตัวแปรสำหรับนำขึ้นโฮสต์ (ใช้ในวง LAN ไม่ต้องตั้ง)
  NETLAB_SETUP_CODE  รหัสตั้งค่า อย่างน้อย 8 ตัว ใช้ตั้งรหัสผู้สอนครั้งแรกแทนการเปิดผ่าน localhost
                     เมื่อตั้งแล้วถือเป็นโหมดออนไลน์: ผู้เรียนใช้ API ไม่ได้จนกว่าผู้สอนจะตั้งรหัสชั้นเรียน
  NETLAB_IP_HEADER   ชื่อ header ที่โฮสต์ใส่ IP จริงของผู้ใช้ เช่น X-Real-IP
                     ห้ามตั้งถ้าไม่ได้อยู่หลัง proxy ของโฮสต์ เพราะผู้ใช้จะปลอม IP ได้

API
  GET    /api/health           ตรวจสถานะเซิร์ฟเวอร์
  GET    /api/labs             รายชื่อแล็บที่บันทึกไว้
  GET    /api/labs/<name>      โหลดแล็บ
  PUT    /api/labs/<name>      บันทึกแล็บ (POST ก็ได้)
  DELETE /api/labs/<name>      ย้ายแล็บไปถังขยะ
  GET    /api/trash            แล็บที่ถูกลบ และเวอร์ชันก่อนถูกบันทึกทับ
  POST   /api/trash/<id>/restore  กู้คืน (ถ้าชื่อซ้ำจะตั้งชื่อใหม่ให้)
  GET    /api/learners/<name>  อ่านความคืบหน้าบทเรียนของผู้เรียน (ชื่อใหม่ได้ exists: false)
  POST   /api/learners/<name>  รวมบทที่ผ่านเข้ากับของเดิม แล้วคืนผลรวม (PUT ก็ได้)
  GET    /api/class            ต้องใช้รหัสชั้นเรียนไหม และเครื่องนี้ใส่แล้วหรือยัง
  POST   /api/class            ใส่รหัสชั้นเรียน (ได้ cookie) ถ้าผู้สอนตั้งไว้ API อื่นทั้งหมดต้องใส่ก่อน
  GET    /api/teacher/class              ดูรหัสชั้นเรียน    POST = ตั้ง เปลี่ยน หรือปิด
  GET    /api/teacher                    ตั้งรหัสผู้สอนแล้วหรือยัง
  POST   /api/teacher/setup|login|password  ตั้งรหัสครั้งแรก (เฉพาะเครื่องเซิร์ฟเวอร์ หรือมี NETLAB_SETUP_CODE) / เข้าใช้ / เปลี่ยนรหัส
  GET    /api/teacher/learners           ความคืบหน้าของทุกคน (ต้องเข้าใช้ก่อน)
  POST   /api/teacher/learners/<name>    รีเซ็ตความคืบหน้า    DELETE = ลบชื่อ
  GET    /api/lessons                    โจทย์ที่ผู้สอนสร้าง
  POST   /api/teacher/lessons            สร้างหรือแก้โจทย์ (มี id = แก้)    DELETE /api/teacher/lessons/<id> = ลบ
  GET    /api/teacher/rooms              แล็บของทุกห้อง สำหรับดูและตรวจ
  POST   /api/teacher/rooms              แจกโจทย์ให้หลายห้อง (ห้องที่ยังไม่มีจะถูกสร้างให้)
  GET    /api/assignments                คะแนนเต็มและกำหนดส่งของแต่ละบท
  POST   /api/teacher/assignments        ตั้งคะแนนเต็มและกำหนดส่งทั้งชุด
  GET    /api/teacher/data               จำนวนข้อมูลที่จะอยู่ในไฟล์สำรอง
  GET    /api/teacher/backup             ดาวน์โหลดข้อมูลทั้งหมดเป็น .zip (ไม่รวมรหัสผู้สอน)
  POST   /api/teacher/restore            กู้คืนจาก .zip (แทนที่ของชื่อเดียวกัน ไม่ลบของอื่น)
  GET    /api/rooms                      ห้องที่ทำแล็บร่วมกัน
  PUT    /api/rooms/<name>               สร้างห้องจากแล็บที่ส่งมา    DELETE = ลบห้องที่ไม่มีคนอยู่
  GET    /api/rooms/<name>/events        เข้าห้องและรับการเปลี่ยนแปลงแบบสด (Server-Sent Events)
  POST   /api/rooms/<name>/ops           ส่งการเปลี่ยนแปลงของแล็บเข้าห้อง
  POST   /api/rooms/<name>/lesson        เปิดบทเรียนเดียวกันให้ทุกคนในห้อง
  POST   /api/rooms/<name>/leave         ออกจากห้องทันที (ไม่ต้องรอให้การเชื่อมต่อหมดเวลา)
"""

import argparse
import errno
import gzip
import hashlib
import hmac
import io
import ipaddress
import json
import os
import queue
import re
import secrets
import shutil
import socket
import socketserver
import sys
import tempfile
import threading
import time
import unicodedata
import webbrowser
import zipfile
import zlib
from datetime import datetime
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

APP_NAME = "NetLab"
APP_VERSION = "4.12.0"

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_DIR = BASE_DIR / "data"
LABS_DIR = DATA_DIR / "labs"
LEARNERS_DIR = DATA_DIR / "learners"
ROOMS_DIR = DATA_DIR / "rooms"
LESSONS_DIR = DATA_DIR / "lessons"
TRASH_DIR = DATA_DIR / "trash"
BACKUPS_DIR = DATA_DIR / "backups"  # สำเนาที่ทำเองก่อนกู้คืนทุกครั้ง
ASSIGN_FILE = DATA_DIR / "assignments.json"
TEACHER_FILE = DATA_DIR / "teacher.json"  # ลืมรหัสผู้สอน: ลบไฟล์นี้แล้วตั้งใหม่
CLASS_FILE = DATA_DIR / "class.json"  # รหัสชั้นเรียน เก็บเป็นข้อความเพื่อให้ผู้สอนเปิดดูได้
PORT_FILE = DATA_DIR / "last_port.txt"

SETUP_CODE = os.environ.get("NETLAB_SETUP_CODE", "").strip()
MIN_SETUP_CODE = 8
IP_HEADER = os.environ.get("NETLAB_IP_HEADER", "").strip()
CLASS_CODE_RE = re.compile(r"^[0-9A-Za-z\u0E00-\u0E7F_\-]{6,40}$")
CLASS_COOKIE = "netlab_class"
CLASS_COOKIE_DAYS = 30
DEVICE_COOKIE = "netlab_teacher_device"
DEVICE_COOKIE_DAYS = 180

MAX_BODY_BYTES = 5 * 1024 * 1024  # 5 MB ต่อแล็บ
LAB_NAME_RE = re.compile(r"^[0-9A-Za-z\u0E00-\u0E7F _\-]{1,60}$")
TRASH_ID_RE = re.compile(r"^(\d{13})-([dr])-[0-9a-f]{6}-([0-9A-Za-z\u0E00-\u0E7F _\-]{1,60})$")  # d = ถูกลบ, r = ถูกบันทึกทับ
MAX_TRASH = 300  # เกินนี้จะลบของเก่าสุดทิ้งจริง
MAX_VERSIONS = 10  # เวอร์ชันก่อนบันทึกทับที่เก็บต่อหนึ่งแล็บ
LEARNER_NAME_RE = re.compile(r"^[0-9A-Za-z\u0E00-\u0E7F _\-]{1,40}$")
LESSON_ID_RE = re.compile(r"^[a-z0-9\-]{1,60}$")
MAX_LESSONS = 200
EPOCH_RE = re.compile(r"^[0-9a-f]{0,32}$")
EVENT_KEY_RE = re.compile(r"^[0-9a-z\-]{6,40}$")
MAX_EVENTS = 100  # เหตุการณ์ (เปิดบท / กดตรวจ) ต่อการส่งหนึ่งครั้ง
MAX_EVENT_AGE = 30 * 24 * 3600 * 1000  # มิลลิวินาที
MAX_BACKUP_BYTES = 100 * 1024 * 1024  # ขนาดไฟล์ .zip
MAX_BACKUP_CONTENT = 300 * 1024 * 1024  # ขนาดเมื่อแตกไฟล์แล้ว
MAX_SNAPSHOTS = 10
BACKUP_MANIFEST = "netlab-backup.json"

TEACHER_SESSION_SECONDS = 8 * 3600
MIN_PASSWORD = 6

ITEM_ID_RE = re.compile(r"^[^\x00-\x1f]{1,120}$")
CLIENT_ID_RE = re.compile(r"^[0-9A-Za-z\-]{6,64}$")
DEVICE_TYPES = {"pc", "hub", "switch", "router", "server", "laptop", "ap", "note"}  # note = โน้ตบนผัง ไม่มีพอร์ต
# ชนิดเงื่อนไขของโจทย์ -> ช่องที่ต้องมี (ต้องตรงกับ CHECKS ใน public/js/lessons.js)
LESSON_CHECKS = {
    "ping": ("a", "b"),
    "noping": ("a", "b"),
    "ping6": ("a", "b"),
    "web": ("a", "b", "port"),
    "noweb": ("a", "b", "port"),
    "mail": ("a", "b"),
    "keepip": ("a",),
    "dhcp": ("a",),
    "nostatic": (),
    "atleast": ("kind", "n"),
    "atmost": ("kind", "n"),
}
MAX_CUSTOM_LESSONS = 60
MAX_LESSON_LAB_BYTES = 400 * 1024
MAX_ROOMS = 100
MAX_ROOM_CLIENTS = 60
MAX_ROOM_DEVICES = 300
MAX_ROOM_LINKS = 600
ROOM_PING_SECONDS = 5

_write_lock = threading.Lock()


# --------------------------------------------------------------------------------------
# ตัวช่วยจัดการไฟล์แล็บ
# --------------------------------------------------------------------------------------
def clean_lab_name(raw):
    """ตรวจชื่อแล็บ: อนุญาตเฉพาะ ไทย อังกฤษ ตัวเลข เว้นวรรค _ - (กันการเจาะ path)"""
    if raw is None:
        return None
    name = unquote(raw).strip()
    if not LAB_NAME_RE.match(name):
        return None
    return name


def lab_path(name):
    return LABS_DIR / f"{name}.json"


def list_labs():
    LABS_DIR.mkdir(parents=True, exist_ok=True)
    labs = []
    for file in LABS_DIR.glob("*.json"):
        try:
            stat = file.stat()
        except OSError:
            continue
        labs.append(
            {
                "name": file.stem,
                "updated": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
                "size": stat.st_size,
            }
        )
    labs.sort(key=lambda item: item["updated"], reverse=True)
    return labs


def validate_lab(data):
    if not isinstance(data, dict):
        return "ข้อมูลแล็บต้องเป็น JSON object"
    if not isinstance(data.get("devices"), list):
        return "ข้อมูลแล็บต้องมี devices เป็นรายการ"
    if not isinstance(data.get("links", []), list):
        return "links ต้องเป็นรายการ"
    return None


def write_json(target, data):
    """เขียนไฟล์ใหม่แล้วค่อยแทนที่ของเดิม ไฟล์จึงไม่ค้างครึ่งเดียว (ผู้เรียกต้องถือล็อกเอง)"""
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix(".json.tmp")
    with open(temp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
    replace_file(temp, target)


def replace_file(source, target):
    """Windows ย้ายทับไฟล์ที่โปรแกรมอื่น (เช่น แอนติไวรัส) เปิดอยู่ไม่ได้ จึงลองซ้ำช่วงสั้น ๆ"""
    for attempt in range(10):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if attempt == 9:
                raise
            time.sleep(0.02)


def read_lab(name):
    """คืนแล็บ หรือ None ถ้าไม่มี  อ่านภายใต้ล็อก เพราะ Windows แทนที่ไฟล์ที่กำลังถูกอ่านไม่ได้"""
    try:
        with _write_lock:
            raw = lab_path(name).read_bytes()
    except FileNotFoundError:
        return None
    return json.loads(raw.decode("utf-8"))


def same_lab(old, new):
    """เทียบเนื้อหาแล็บโดยไม่สนเวลาที่บันทึก"""
    strip = lambda lab: {key: value for key, value in lab.items() if key != "savedAt"}
    return isinstance(old, dict) and strip(old) == strip(new)


def save_lab(name, data):
    target = lab_path(name)
    with _write_lock:
        if target.is_file():
            try:
                old = json.loads(target.read_text(encoding="utf-8"))
            except ValueError:
                old = None
            if not same_lab(old, data):
                keep_version(name)
        write_json(target, data)
        return datetime.fromtimestamp(target.stat().st_mtime).isoformat(timespec="seconds")


# --------------------------------------------------------------------------------------
# ถังขยะ: ชื่อไฟล์คือ <เวลา>-<d หรือ r>-<สุ่ม>-<ชื่อแล็บ>.json  ทุกฟังก์ชันที่ขึ้นต้นด้วย _ ต้องถือ _write_lock ก่อนเรียก
# --------------------------------------------------------------------------------------
def _trash_path(name, reason):
    TRASH_DIR.mkdir(parents=True, exist_ok=True)
    return TRASH_DIR / f"{int(time.time() * 1000):013d}-{reason}-{secrets.token_hex(3)}-{name}.json"


def _trash_items():
    """รายการในถังขยะ ใหม่สุดก่อน  [(ไฟล์, เวลา, เหตุผล, ชื่อแล็บ)]"""
    items = []
    for file in TRASH_DIR.glob("*.json"):
        match = TRASH_ID_RE.match(file.stem)
        if match:
            items.append((file, int(match[1]), match[2], match[3]))
    items.sort(key=lambda item: item[1], reverse=True)
    return items


def _trim_trash(name):
    items = _trash_items()
    versions = [item for item in items if item[2] == "r" and item[3].lower() == name.lower()]
    extra = versions[MAX_VERSIONS:]
    left = [item for item in items if item not in extra]
    if len(left) > MAX_TRASH:
        # ทิ้งเวอร์ชันเก่าของแล็บที่ยังอยู่ก่อน แล้วจึงทิ้งแล็บที่ถูกลบซึ่งเก่าที่สุด
        oldest = sorted(left, key=lambda item: (item[2] == "d", item[1]))
        extra += oldest[: len(left) - MAX_TRASH]
    for item in extra:
        try:
            item[0].unlink(missing_ok=True)
        except OSError as exc:
            print(f"! ลบไฟล์เก่าในถังขยะไม่ได้ {item[0].name}: {exc}", flush=True)


def keep_version(name):
    """เก็บสำเนาก่อนถูกบันทึกทับ (ผู้เรียกต้องถือล็อกเอง)"""
    _trash_path(name, "r").write_bytes(lab_path(name).read_bytes())
    _trim_trash(name)


def trash_lab(name):
    """ย้ายแล็บไปถังขยะ  คืน False ถ้าไม่มีแล็บนี้"""
    with _write_lock:
        if not lab_path(name).is_file():
            return False
        replace_file(lab_path(name), _trash_path(name, "d"))
        _trim_trash(name)
    return True


def list_trash():
    with _write_lock:
        items = _trash_items()
    return [
        {
            "id": file.stem,
            "name": name,
            "reason": "deleted" if reason == "d" else "replaced",
            "at": datetime.fromtimestamp(stamp / 1000).isoformat(timespec="seconds"),
        }
        for file, stamp, reason, name in items
    ]


def restore_lab(trash_id):
    """คืนชื่อแล็บที่กู้กลับมา หรือ None ถ้าไม่พบ  ไม่เขียนทับแล็บที่มีอยู่"""
    match = TRASH_ID_RE.match(trash_id)
    if not match:
        return None
    with _write_lock:
        file = TRASH_DIR / f"{trash_id}.json"
        if not file.is_file():
            return None
        name, number = match[3], 1
        while lab_path(name).exists():
            suffix = " กู้คืน" if number == 1 else f" กู้คืน {number}"
            name = match[3][: 60 - len(suffix)].rstrip() + suffix
            number += 1
        replace_file(file, lab_path(name))
    return name


# --------------------------------------------------------------------------------------
# ความคืบหน้าของผู้เรียน (ไม่มีรหัสผ่าน ใครใช้ชื่อเดียวกันจะเห็นและเพิ่มข้อมูลชุดเดียวกัน)
# --------------------------------------------------------------------------------------
def clean_learner_name(raw):
    """จัดรูปชื่อผู้เรียน: รวมเว้นวรรคซ้ำ และอนุญาตอักขระชุดเดียวกับชื่อแล็บ"""
    name = " ".join(unicodedata.normalize("NFC", unquote(raw)).split())
    return name if LEARNER_NAME_RE.match(name) else None


def learner_path(name):
    # ตัวพิมพ์เล็ก/ใหญ่ถือเป็นคนเดียวกัน และมีคำนำหน้าเพื่อเลี่ยงชื่อต้องห้ามของ Windows เช่น CON, NUL
    return LEARNERS_DIR / f"learner-{name.lower()}.json"


def load_learner(name):
    """คืน None ถ้ายังไม่มีชื่อนี้ และเกิด ValueError ถ้าไฟล์เสียหาย"""
    try:
        with open(learner_path(name), "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except FileNotFoundError:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("done"), list):
        raise ValueError("ไฟล์ความคืบหน้าเสียหาย")
    return data


def validate_progress(data):
    if not isinstance(data, dict) or not isinstance(data.get("done"), list):
        return "ข้อมูลความคืบหน้าต้องมี done เป็นรายการ"
    if len(data["done"]) > MAX_LESSONS:
        return "จำนวนบทเรียนมากเกินกำหนด"
    if not all(isinstance(item, str) and LESSON_ID_RE.match(item) for item in data["done"]):
        return "รหัสบทเรียนไม่ถูกต้อง"
    epoch = data.get("epoch") or ""
    if not isinstance(epoch, str) or not EPOCH_RE.match(epoch):
        return "epoch ไม่ถูกต้อง"
    events = data.get("events", [])
    if not isinstance(events, list) or len(events) > MAX_EVENTS or not all(map(valid_event, events)):
        return "ข้อมูลการตรวจคำตอบไม่ถูกต้อง"
    return None


def valid_texts(value):
    return isinstance(value, list) and len(value) <= 40 and all(isinstance(x, str) and len(x) <= 200 for x in value)


def valid_event(event):
    """miss: None = เพิ่งเปิดบท, [] = ผ่าน, [ข้อความ] = ข้อที่ยังไม่ผ่าน   ago = ผ่านมาแล้วกี่มิลลิวินาที"""
    return (
        isinstance(event, dict)
        and isinstance(event.get("key"), str)
        and bool(EVENT_KEY_RE.match(event["key"]))
        and isinstance(event.get("lesson"), str)
        and bool(LESSON_ID_RE.match(event["lesson"]))
        and type(event.get("ago")) is int
        and type(event.get("hints")) is int
        and 0 <= event["hints"] <= 100
        and (event.get("miss") is None or valid_texts(event["miss"]))
    )


def passed_times(data):
    """{รหัสบท: เวลาที่ผ่าน (ms)}  ไฟล์จากรุ่นก่อน 3.5 ไม่มีเวลา จึงใช้เวลาที่ไฟล์ถูกแก้ล่าสุด ซึ่งช้าสุดที่เป็นไปได้"""
    try:
        fallback = int(datetime.fromisoformat(data.get("updated", "")).timestamp() * 1000)
    except (ValueError, TypeError, OSError):
        fallback = 0
    known = data.get("passed") or {}
    return {lesson: known.get(lesson, fallback) for lesson in data["done"]}


def apply_events(old, events, now):
    """รวมเหตุการณ์เข้ากับของเดิม  คืน (tries, keys, เวลาที่ผ่านของแต่ละบท, มีอะไรเปลี่ยนไหม)"""
    tries = {key: dict(value) for key, value in (old.get("tries") or {}).items()} if old else {}
    keys = list(old.get("keys") or []) if old else []
    finished = set(old["done"]) if old else set()
    passed, changed = {}, False
    for event in events:
        lesson = event["lesson"]
        # key กันนับซ้ำเมื่อเครื่องผู้เรียนส่งใหม่เพราะไม่ได้รับคำตอบ, บทที่ผ่านแล้วไม่ต้องนับต่อ
        if event["key"] in keys or lesson in finished or (lesson not in tries and len(tries) >= MAX_LESSONS):
            continue
        at = now - min(max(event["ago"], 0), MAX_EVENT_AGE)
        entry = tries.setdefault(lesson, {"n": 0, "hints": 0, "opened": at, "at": at, "miss": []})
        entry["hints"] = max(entry["hints"], event["hints"])
        entry["at"] = max(entry["at"], at)
        if event["miss"] is not None:
            entry["n"] += 1
            entry["miss"] = event["miss"]
            if not event["miss"]:
                passed[lesson] = at
                finished.add(lesson)
        keys.append(event["key"])
        changed = True
    return tries, keys[-2 * MAX_EVENTS :], passed, changed


def merge_learner(name, done, epoch="", events=()):
    """อ่าน รวม และเขียนภายใต้ล็อกเดียว หลายเครื่องส่งพร้อมกันจึงไม่ทับกัน

    epoch เปลี่ยนเมื่อผู้สอนรีเซ็ตหรือลบ เครื่องที่ยังถือ epoch เก่าจะไม่ได้รวมของเก่ากลับเข้ามา
    คืน (ข้อมูล, ถูกรีเซ็ตหรือไม่)
    """
    target = learner_path(name)
    with _write_lock:
        old = load_learner(name)
        if old and old.get("epoch", "") != epoch:
            return old, True
        merged = list(dict.fromkeys((old["done"] if old else []) + done))
        now = int(time.time() * 1000)
        tries, keys, passed, changed = apply_events(old, events, now)
        if old and merged == old["done"] and not changed and not old.get("deleted"):
            return old, False
        if len(merged) > MAX_LESSONS:
            raise OverflowError("จำนวนบทเรียนมากเกินกำหนด")
        data = {
            "name": old.get("name", name) if old else name,
            "done": merged,
            "passed": {lesson: passed.get(lesson, now) for lesson in merged} | (passed_times(old) if old else {}),
            "tries": tries,
            "keys": keys,
            "epoch": epoch,
            "updated": datetime.now().isoformat(timespec="seconds"),
        }
        write_json(target, data)
    return data, False


def reset_learner(name, deleted):
    """ล้างความคืบหน้า  deleted = ซ่อนชื่อออกจากรายการด้วย  คืน False ถ้าไม่มีชื่อนี้"""
    with _write_lock:
        old = load_learner(name)
        if not old or old.get("deleted"):
            return False
        write_json(
            learner_path(name),
            {
                "name": old.get("name", name),
                "done": [],
                "epoch": secrets.token_hex(8),
                "deleted": deleted,
                "updated": datetime.now().isoformat(timespec="seconds"),
            },
        )
    return True


def list_learners():
    learners = []
    with _write_lock:
        for file in LEARNERS_DIR.glob("learner-*.json"):
            try:
                with open(file, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                if data.get("deleted"):
                    continue
                learners.append(
                    {
                        "name": data["name"],
                        "done": list(data["done"]),
                        "updated": data.get("updated", ""),
                        "passed": passed_times(data),
                        "tries": data.get("tries") or {},
                    }
                )
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                learners.append({"name": file.stem[len("learner-"):], "done": [], "updated": "", "passed": {}, "tries": {}, "broken": True})
    learners.sort(key=lambda item: item["name"].lower())
    return learners


# --------------------------------------------------------------------------------------
# คะแนนเต็มและกำหนดส่ง  {รหัสบท: {points, due (ms, 0 = ไม่กำหนด), late (% ของคะแนนเมื่อส่งช้า)}}
# --------------------------------------------------------------------------------------
def clean_assignments(raw):
    """คืนข้อมูลที่ตรวจแล้ว หรือ None ถ้ารูปแบบผิด"""
    if not isinstance(raw, dict) or len(raw) > MAX_LESSONS:
        return None
    limits = {"points": 1000, "due": 2**52, "late": 100}
    cleaned = {}
    for lesson, rule in raw.items():
        if not LESSON_ID_RE.match(lesson) or not isinstance(rule, dict):
            return None
        if not all(type(rule.get(key)) is int and 0 <= rule[key] <= top for key, top in limits.items()):
            return None
        cleaned[lesson] = {key: rule[key] for key in limits}
    return cleaned


def load_assignments():
    try:
        with _write_lock, open(ASSIGN_FILE, "r", encoding="utf-8") as fh:
            return clean_assignments(json.load(fh)) or {}
    except FileNotFoundError:
        return {}


# --------------------------------------------------------------------------------------
# โจทย์ที่ผู้สอนสร้าง
# --------------------------------------------------------------------------------------
def list_lessons():
    lessons = []
    with _write_lock:
        for file in LESSONS_DIR.glob("c-*.json"):
            try:
                with open(file, "r", encoding="utf-8") as fh:
                    lessons.append(json.load(fh))
            except (OSError, ValueError):
                print(f"! ข้ามไฟล์โจทย์ที่เสียหาย {file.name}", flush=True)
    lessons.sort(key=lambda item: (item.get("created", ""), item.get("id", "")))
    return lessons


def clean_check(raw, devices):
    if not isinstance(raw, dict) or raw.get("type") not in LESSON_CHECKS:
        return None
    check = {"type": raw["type"]}
    for field in LESSON_CHECKS[raw["type"]]:
        value = raw.get(field)
        if field in ("a", "b"):
            ok = isinstance(value, str) and value in devices
        elif field == "kind":
            ok = isinstance(value, str) and value in DEVICE_TYPES and value != "note"
        else:
            ok = type(value) is int and (1 <= value <= 65535 if field == "port" else 0 <= value <= 100)
        if not ok:
            return None
        check[field] = value
    return check if check.get("a") != check.get("b") or "a" not in check else None


def clean_lesson(raw):
    """คืน (โจทย์ที่ตรวจแล้ว, ข้อความผิดพลาด)"""
    title, goal, hints, checks = (raw.get(key) for key in ("title", "goal", "hints", "checks"))
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 80:
        return None, "ใส่ชื่อโจทย์ (ไม่เกิน 80 ตัว)"
    if not isinstance(goal, str) or not 1 <= len(goal.strip()) <= 500:
        return None, "ใส่คำอธิบายโจทย์ (ไม่เกิน 500 ตัว)"
    if not isinstance(hints, list) or len(hints) > 6 or not all(isinstance(x, str) and 1 <= len(x) <= 300 for x in hints):
        return None, "คำใบ้มีได้ไม่เกิน 6 ข้อ ข้อละไม่เกิน 300 ตัว"
    lab = raw.get("lab")
    problem = validate_lab(lab)
    if problem:
        return None, problem
    if len(json.dumps(lab, ensure_ascii=False).encode("utf-8")) > MAX_LESSON_LAB_BYTES:
        return None, "แล็บเริ่มต้นใหญ่เกินกำหนด"
    if not all(isinstance(d, dict) and isinstance(d.get("id"), str) and d.get("type") in DEVICE_TYPES for d in lab["devices"]):
        return None, "แล็บเริ่มต้นมีอุปกรณ์ที่ไม่ถูกต้อง"
    devices = {d["id"] for d in lab["devices"]}
    if not isinstance(checks, list) or not 1 <= len(checks) <= 12:
        return None, "ต้องมีเงื่อนไข 1 ถึง 12 ข้อ"
    cleaned = [clean_check(x, devices) for x in checks]
    if None in cleaned:
        return None, f"เงื่อนไขข้อ {cleaned.index(None) + 1} ไม่ครบหรือไม่ถูกต้อง"
    return {
        "title": title.strip(),
        "goal": goal.strip(),
        "hints": hints,
        "checks": cleaned,
        "lab": {"devices": lab["devices"], "links": lab.get("links", [])},
    }, None


def save_lesson(lesson_id, lesson):
    """คืนข้อความผิดพลาด หรือ None"""
    now = datetime.now().isoformat(timespec="seconds")
    with _write_lock:
        if lesson_id:
            file = LESSONS_DIR / f"{lesson_id}.json"
            if not file.is_file():
                return "ไม่พบโจทย์นี้แล้ว"
            with open(file, "r", encoding="utf-8") as fh:
                created = json.load(fh).get("created", now)
        else:
            if len(list(LESSONS_DIR.glob("c-*.json"))) >= MAX_CUSTOM_LESSONS:
                return f"สร้างโจทย์ได้ไม่เกิน {MAX_CUSTOM_LESSONS} ข้อ"
            lesson_id, created = "c-" + secrets.token_hex(6), now
        write_json(LESSONS_DIR / f"{lesson_id}.json", {"id": lesson_id, **lesson, "created": created, "updated": now})
    return None


# --------------------------------------------------------------------------------------
# ผู้สอน: รหัสผ่านเก็บเป็นค่าแฮช และสิทธิ์เข้าใช้อยู่ในหน่วยความจำ (ปิดเซิร์ฟเวอร์แล้วต้องเข้าใหม่)
# --------------------------------------------------------------------------------------
def same_text(a, b):
    return hmac.compare_digest(a.encode("utf-8", "replace"), b.encode("utf-8", "replace"))


class Limiter:
    """จำกัดการเดารหัส: ผิดครบ limit ครั้งใน window วินาที ต้องรอ block วินาที

    นับไว้ก่อนตรวจรหัส แล้วค่อยถอนเมื่อรหัสถูก การยิงพร้อมกันหลายคำขอจึงเลี่ยงไม่ได้
    """

    def __init__(self, limit, window, block):
        self.limit, self.window, self.block = limit, window, block
        self.lock = threading.Lock()
        self.entries = {}  # ใคร -> [เวลาที่ลอง, เวลาที่ลองใหม่ได้]

    def attempt(self, key):
        """คืนวินาทีที่ต้องรอ (0 = ลองได้ และนับครั้งนี้แล้ว)"""
        now = time.monotonic()
        with self.lock:
            if len(self.entries) > 5000:
                self.entries = {k: e for k, e in self.entries.items() if e[1] > now or e[0][-1:] > [now - self.window]}
            entry = self.entries.setdefault(key, [[], 0])
            if entry[1] > now:
                return int(entry[1] - now + 0.999)
            entry[0] = [at for at in entry[0] if at > now - self.window] + [now]
            if len(entry[0]) >= self.limit:
                entry[1] = now + self.block
            return 0

    def undo(self, key):
        """รหัสถูก: ถอนครั้งล่าสุดออก แต่ยังจำครั้งที่ผิดไว้"""
        with self.lock:
            entry = self.entries.get(key)
            if entry and entry[0]:
                entry[0].pop()
                if len(entry[0]) < self.limit:
                    entry[1] = 0

    def clear(self, key):
        with self.lock:
            self.entries.pop(key, None)


login_limit = Limiter(5, 15 * 60, 30)
setup_limit = Limiter(5, 15 * 60, 30)
class_limit = Limiter(30, 60, 30)  # ทั้งห้องมักออกเน็ตด้วย IP เดียวกัน จึงยอมให้พิมพ์ผิดได้มากกว่า


class Teacher:
    def __init__(self):
        self.lock = threading.Lock()
        self.sessions = {}  # token -> เวลาหมดอายุ

    @staticmethod
    def digest(password, salt):
        return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 300_000).hex()

    @staticmethod
    def configured():
        return TEACHER_FILE.is_file()

    def set_password(self, password, first):
        salt = secrets.token_hex(16)
        data = {"salt": salt, "hash": self.digest(password, salt)}
        with self.lock:
            if first and self.configured():
                return False
            write_json(TEACHER_FILE, data)
            self.sessions.clear()
        return True

    def check(self, password):
        with self.lock:
            try:
                with open(TEACHER_FILE, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                salt, wanted = data["salt"], data["hash"]
            except (OSError, ValueError, KeyError, TypeError):
                return False
        return hmac.compare_digest(self.digest(password, salt), wanted)

    def device_mark(self, device):
        """ลายเซ็นของเบราว์เซอร์ที่ผู้สอนเคยเข้าใช้สำเร็จ เปลี่ยนรหัสผู้สอนแล้วของเดิมใช้ไม่ได้"""
        with self.lock:
            try:
                with open(TEACHER_FILE, "r", encoding="utf-8") as fh:
                    key = bytes.fromhex(json.load(fh)["hash"])
            except (OSError, ValueError, KeyError, TypeError):
                return ""
        return hmac.new(key, b"device:" + device.encode("utf-8", "replace"), hashlib.sha256).hexdigest()

    def new_device(self):
        device = secrets.token_hex(16)
        return f"{device}.{self.device_mark(device)}"

    def known_device(self, cookie):
        """คืนรหัสเครื่องถ้า cookie เป็นของจริง ไม่งั้นคืนค่าว่าง"""
        device, _, mark = cookie.partition(".")
        wanted = self.device_mark(device) if device and mark else ""
        return device if wanted and same_text(mark, wanted) else ""

    def open_session(self):
        token = secrets.token_urlsafe(32)
        now = time.monotonic()
        with self.lock:
            self.sessions = {key: end for key, end in self.sessions.items() if end > now}
            self.sessions[token] = now + TEACHER_SESSION_SECONDS
        return token

    def valid(self, token):
        with self.lock:
            return self.sessions.get(token, 0) > time.monotonic()


teacher = Teacher()


class Classroom:
    """รหัสชั้นเรียน: ผู้เรียนทุกคนใช้รหัสเดียวกัน ใส่ครั้งเดียวแล้วได้ cookie

    ค่าใน cookie คำนวณจากไฟล์ จึงยังใช้ได้หลังเซิร์ฟเวอร์เปิดใหม่ และเปลี่ยนรหัสแล้วของเดิมใช้ไม่ได้ทันที
    """

    def __init__(self):
        self.lock = threading.Lock()
        self.broken = False
        self.code, self.token = "", ""
        try:
            with open(CLASS_FILE, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if data["code"]:
                self.code, self.token = data["code"], self.sign(data["code"], data["key"])
        except FileNotFoundError:
            pass
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            self.broken = True  # อ่านไม่ได้ต้องปิดไว้ก่อน ห้ามเปิดให้ทุกคน

    @staticmethod
    def sign(code, key):
        return hmac.new(bytes.fromhex(key), b"class:" + code.encode("utf-8"), hashlib.sha256).hexdigest()

    @staticmethod
    def clean(raw):
        code = unicodedata.normalize("NFC", raw).strip() if isinstance(raw, str) else ""
        return code if CLASS_CODE_RE.match(code) else ""

    def required(self):
        return bool(SETUP_CODE or self.code or self.broken)

    def valid(self, token):
        wanted = self.token
        return bool(wanted) and same_text(token, wanted)

    def matches(self, raw):
        wanted = self.code
        return bool(wanted) and same_text(self.clean(raw).casefold(), wanted.casefold())

    def set_code(self, code):
        """code ว่าง = ปิดการใช้รหัส"""
        with self.lock:
            if code == self.code and not self.broken:
                return
            key = secrets.token_hex(32)
            write_json(CLASS_FILE, {"code": code, "key": key})
            self.code, self.token, self.broken = code, self.sign(code, key) if code else "", False


classroom = Classroom()


# --------------------------------------------------------------------------------------
# ห้องทำแล็บร่วมกัน: เซิร์ฟเวอร์เรียงลำดับการเปลี่ยนแปลง ทุกเครื่องทำตามลำดับเดียวกันจึงได้ผลตรงกัน
# apply_ops ต้องทำงานเหมือน NL.Collab.apply ใน public/js/collab.js
# --------------------------------------------------------------------------------------
def port_count(device):
    ports = device.get("ports")
    return len(ports) if isinstance(ports, list) else 0


def apply_ops(devices, links, ops):
    for item in ops["delL"]:
        links.pop(item, None)
    for item in ops["delD"]:
        devices.pop(item, None)
        for key in [k for k, link in links.items() if item in (link["a"]["dev"], link["b"]["dev"])]:
            del links[key]
    for item, values in ops["setD"]:
        if item in devices:
            devices[item].update(values)
        elif "type" in values and "ports" in values:
            devices[item] = dict(values)
    for item, link in ops["setL"]:
        links.pop(item, None)
        ends = [(link[side]["dev"], link[side]["port"]) for side in ("a", "b")]
        if ends[0][0] == ends[1][0]:
            continue
        if any(dev not in devices or port >= port_count(devices[dev]) for dev, port in ends):
            continue
        used = {(other[side]["dev"], other[side]["port"]) for other in links.values() for side in ("a", "b")}
        if used.isdisjoint(ends):
            links[item] = link


def valid_id(value):
    return isinstance(value, str) and bool(ITEM_ID_RE.match(value))


# ต้องตรงกับ CABLES และ LENGTH_MAX ใน public/js/switching.js
CABLES = ("auto", "straight", "cross", "fiber")
CABLE_LENGTH_MAX = 20000


def valid_link(link):
    if not isinstance(link, dict):
        return False
    for side in ("a", "b"):
        end = link.get(side)
        if not isinstance(end, dict) or not valid_id(end.get("dev")) or type(end.get("port")) is not int or end["port"] < 0:
            return False
    if link.get("cable", "auto") not in CABLES:
        return False
    length = link.get("length", 10)
    if type(length) is not int or not 1 <= length <= CABLE_LENGTH_MAX:
        return False
    return link.get("loss", 0) in (0, 5, 10, 25, 100)  # ต้องตรงกับ LOSS_LEVELS ใน public/js/engine.js


def valid_device(values):
    if not isinstance(values, dict):
        return False
    if "type" in values and values["type"] not in DEVICE_TYPES:
        return False
    return "ports" not in values or (isinstance(values["ports"], list) and len(values["ports"]) <= 16)


def clean_ops(raw):
    """คืน ops ที่ตรวจแล้ว หรือ None ถ้ารูปแบบผิด"""
    if not isinstance(raw, dict):
        return None
    ops = {key: raw.get(key, []) for key in ("delL", "delD", "setD", "setL")}
    if not all(isinstance(value, list) and len(value) <= 2000 for value in ops.values()):
        return None
    if not all(valid_id(item) for key in ("delL", "delD") for item in ops[key]):
        return None
    for key, check in (("setD", valid_device), ("setL", valid_link)):
        for pair in ops[key]:
            if not isinstance(pair, list) or len(pair) != 2 or not valid_id(pair[0]) or not check(pair[1]):
                return None
    return ops


class Room:
    def __init__(self, name, devices=None, links=None, rev=0, lesson="", era=0):
        self.name = name
        self.devices = devices or {}
        self.links = links or {}
        self.rev = rev
        self.era = era  # เพิ่มเมื่อแล็บทั้งห้องถูกแทนที่ การแก้ที่ค้างมาจากแล็บเดิมจะไม่ปนเข้าแล็บใหม่
        self.lesson = lesson  # รหัสบทเรียนที่ห้องกำลังทำ
        self.clients = {}  # client id -> (ชื่อ, คิวข้อความ)
        self.removed = False
        self.lock = threading.RLock()

    @property
    def file(self):
        return room_path(self.name)

    def state(self):
        return {"type": "state", "rev": self.rev, "era": self.era, "devices": list(self.devices.items()), "links": list(self.links.items()), "lesson": self.lesson}

    def record(self):
        """สิ่งที่เก็บลงไฟล์"""
        return {
            "name": self.name,
            "rev": self.rev,
            "era": self.era,
            "lesson": self.lesson,
            "devices": self.devices,
            "links": self.links,
        }

    def lab(self):
        return {
            "devices": list(self.devices.values()),
            "links": [{**link, "id": key} for key, link in self.links.items()],
        }

    def replace(self, devices, links, lesson, why):
        """แทนที่แล็บทั้งห้อง ของเดิมย้ายไปถังขยะ  why บอกหน้าเว็บว่าเพราะอะไร  คืน False ถ้าห้องถูกลบแล้ว"""
        with self.lock:
            if self.removed:
                return False
            if self.devices:
                with _write_lock:
                    write_json(_trash_path(f"ห้อง {self.name}", "d"), self.lab())
                    _trim_trash(f"ห้อง {self.name}")
            self.devices, self.links, self.lesson = devices, links, lesson
            self.rev += 1
            self.era += 1
            self.save()
            self.broadcast({**self.state(), "why": why})
            return True

    def save(self):
        try:
            write_json(self.file, self.record())
        except OSError as exc:
            print(f"! บันทึกห้อง {self.name} ไม่สำเร็จ: {exc}", flush=True)

    def broadcast(self, message):
        text = json.dumps(message, ensure_ascii=False)
        for client, (_, inbox) in list(self.clients.items()):
            try:
                inbox.put_nowait(text)
            except queue.Full:  # เครื่องที่รับไม่ทันให้หลุดไป แล้วต่อใหม่รับสถานะล่าสุดทั้งก้อน
                self.drop(client, inbox)

    def drop(self, client, inbox):
        entry = self.clients.get(client)
        if entry and entry[1] is inbox:
            del self.clients[client]
        try:
            while True:
                inbox.get_nowait()
        except queue.Empty:
            inbox.put_nowait(None)

    def send_members(self):
        self.broadcast({"type": "members", "members": [user for user, _ in self.clients.values()]})

    def join(self, client, user):
        """คืนคิวข้อความ หรือ None ถ้าห้องเต็มหรือถูกลบแล้ว"""
        with self.lock:
            if self.removed or (client not in self.clients and len(self.clients) >= MAX_ROOM_CLIENTS):
                return None
            if client in self.clients:
                self.drop(client, self.clients[client][1])
            inbox = queue.Queue(maxsize=500)
            inbox.put_nowait(json.dumps(self.state(), ensure_ascii=False))
            self.clients[client] = (user, inbox)
            self.send_members()
            return inbox

    def leave(self, client, inbox):
        with self.lock:
            entry = self.clients.get(client)
            if entry and entry[1] is inbox:
                del self.clients[client]
                self.send_members()

    def set_lesson(self, client, lesson):
        with self.lock:
            if self.removed:
                return
            self.lesson = lesson
            self.save()
            self.broadcast({"type": "lesson", "by": client, "lesson": lesson})

    def kick(self, client):
        with self.lock:
            entry = self.clients.get(client)
            if entry:
                self.drop(client, entry[1])
                self.send_members()

    def change(self, client, ops, era=None):
        """คืน rev ใหม่ หรือ None ถ้าแล็บจะใหญ่เกินกำหนด"""
        with self.lock:
            if self.removed:
                return None
            if era is not None and era != self.era:
                return self.rev  # แก้จากแล็บก่อนถูกแทนที่ ไม่ใช้ เครื่องนั้นจะได้สถานะใหม่ทาง events
            devices = {key: dict(value) for key, value in self.devices.items()}
            links = dict(self.links)
            apply_ops(devices, links, ops)
            if len(devices) > MAX_ROOM_DEVICES or len(links) > MAX_ROOM_LINKS:
                return None
            self.devices, self.links = devices, links
            self.rev += 1
            self.save()
            self.broadcast({"type": "ops", "rev": self.rev, "by": client, "ops": ops})
            return self.rev


def room_path(name):
    return ROOMS_DIR / f"room-{name.lower()}.json"


class Rooms:
    def __init__(self):
        self.lock = threading.Lock()
        self.live = {}

    def get(self, name):
        """ห้องที่เปิดอยู่ หรือโหลดจากไฟล์ (หลังเปิดเซิร์ฟเวอร์ใหม่) หรือ None"""
        with self.lock:
            return self._get(name)

    def _get(self, name):
        key = name.lower()
        if key not in self.live:
            try:
                with open(room_path(name), "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                self.live[key] = Room(data["name"], data["devices"], data["links"], data["rev"], data.get("lesson", ""), data.get("era", 0))
            except (OSError, ValueError, KeyError, TypeError):
                return None
        return self.live[key]

    def create(self, name, ops, lesson=""):
        """คืน (ห้อง, ข้อความผิดพลาด)"""
        with self.lock:
            if room_path(name).exists() or name.lower() in self.live:
                return None, "มีห้องชื่อนี้อยู่แล้ว"
            if len(list(ROOMS_DIR.glob("room-*.json"))) >= MAX_ROOMS:
                return None, "มีห้องเต็มจำนวนแล้ว ลบห้องที่ไม่ใช้ก่อน"
            room = Room(name, lesson=lesson)
            apply_ops(room.devices, room.links, ops)
            if len(room.devices) > MAX_ROOM_DEVICES or len(room.links) > MAX_ROOM_LINKS:
                return None, "แล็บใหญ่เกินกำหนด"
            write_json(room.file, room.record())
            self.live[name.lower()] = room
            return room, None

    def assign(self, name, ops, lesson):
        """แจกโจทย์ให้ห้อง  คืนข้อความผิดพลาด หรือ None"""
        room = self.get(name)
        if not room:
            return self.create(name, ops, lesson)[1]
        devices, links = {}, {}
        apply_ops(devices, links, ops)
        if len(devices) > MAX_ROOM_DEVICES or len(links) > MAX_ROOM_LINKS:
            return "แล็บใหญ่เกินกำหนด"
        return None if room.replace(devices, links, lesson, "assign") else "ห้องนี้เพิ่งถูกลบ ลองอีกครั้ง"

    def restore(self, data):
        """กู้ห้องจากไฟล์สำรอง ถ้ามีคนอยู่ในห้องจะเห็นแล็บเปลี่ยนทันที"""
        with self.lock:
            room = self._get(data["name"])
            if not room:
                write_json(room_path(data["name"]), data)
            elif (room.devices, room.links, room.lesson) != (data["devices"], data["links"], data["lesson"]):
                room.replace(data["devices"], data["links"], data["lesson"], "restore")

    def remove(self, name):
        with self.lock:
            room = self._get(name)
            if not room:
                return "ไม่พบห้องนี้"
            with room.lock:
                if room.clients:
                    return "ยังมีคนอยู่ในห้อง"
                room.removed = True
                room.file.unlink(missing_ok=True)
                self.live.pop(name.lower(), None)
        return None

    def all(self):
        with self.lock:
            names = [file.stem[len("room-"):] for file in ROOMS_DIR.glob("room-*.json")]
            return [room for room in map(self._get, names) if room]

    def list(self):
        return sorted(
            ({"name": r.name, "members": len(r.clients), "devices": len(r.devices)} for r in self.all()),
            key=lambda item: (-item["members"], item["name"].lower()),
        )

    def details(self):
        found = []
        for room in self.all():
            with room.lock:
                found.append(
                    {
                        "name": room.name,
                        "members": [user for user, _ in room.clients.values()],
                        "lesson": room.lesson,
                        "lab": room.lab(),
                    }
                )
        found.sort(key=lambda item: item["name"].lower())
        return found


rooms = Rooms()


# --------------------------------------------------------------------------------------
# สำรองและกู้คืนข้อมูลทั้งหมด (ไม่รวมรหัสผู้สอนและ port)
# --------------------------------------------------------------------------------------
BACKUP_FOLDERS = {"labs": LABS_DIR, "learners": LEARNERS_DIR, "lessons": LESSONS_DIR, "trash": TRASH_DIR}


def data_counts():
    counts = {key: len(list(folder.glob("*.json"))) for key, folder in BACKUP_FOLDERS.items()}
    return {**counts, "rooms": len(list(ROOMS_DIR.glob("room-*.json")))}


def write_backup(target):
    """เขียน .zip ลงไฟล์ที่เปิดไว้"""
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as bundle:
        manifest = {"app": APP_NAME, "version": APP_VERSION, "created": datetime.now().isoformat(timespec="seconds")}
        bundle.writestr(BACKUP_MANIFEST, json.dumps(manifest, ensure_ascii=False))
        with _write_lock:
            for key, folder in BACKUP_FOLDERS.items():
                for file in sorted(folder.glob("*.json")):
                    bundle.writestr(f"{key}/{file.name}", file.read_bytes())
            if ASSIGN_FILE.is_file():
                bundle.writestr(ASSIGN_FILE.name, ASSIGN_FILE.read_bytes())
        for room in rooms.all():
            with room.lock:
                text = json.dumps(room.record(), ensure_ascii=False)
            bundle.writestr(f"rooms/{room.file.name}", text)


def valid_learner_file(stem, data):
    if not isinstance(data, dict) or validate_progress({**data, "events": []}) or not isinstance(data.get("name"), str):
        return False
    if clean_learner_name(data["name"]) != data["name"] or learner_path(data["name"]).stem != stem:
        return False
    passed, tries, keys = data.get("passed", {}), data.get("tries", {}), data.get("keys", [])
    return (
        isinstance(data.get("updated", ""), str)
        and isinstance(passed, dict)
        and all(type(value) is int for value in passed.values())
        and isinstance(tries, dict)
        and all(
            isinstance(entry, dict)
            and all(type(entry.get(key)) is int for key in ("n", "hints", "opened", "at"))
            and valid_texts(entry.get("miss"))
            for entry in tries.values()
        )
        and isinstance(keys, list)
        and all(isinstance(key, str) for key in keys)
    )


def valid_room_file(stem, data):
    return (
        isinstance(data, dict)
        and isinstance(data.get("name"), str)
        and clean_learner_name(data["name"]) == data["name"]
        and room_path(data["name"]).stem == stem
        and type(data.get("rev")) is int
        and type(data.get("era", 0)) is int
        and isinstance(data.get("lesson"), str)
        and isinstance(data.get("devices"), dict)
        and len(data["devices"]) <= MAX_ROOM_DEVICES
        and all(valid_id(key) and valid_device(value) and "type" in value and "ports" in value for key, value in data["devices"].items())
        and isinstance(data.get("links"), dict)
        and len(data["links"]) <= MAX_ROOM_LINKS
        and all(valid_id(key) and valid_link(value) for key, value in data["links"].items())
    )


def valid_backup_item(folder, stem, data):
    if folder == "labs":
        return bool(LAB_NAME_RE.match(stem)) and validate_lab(data) is None
    if folder == "trash":
        return bool(TRASH_ID_RE.match(stem)) and validate_lab(data) is None
    if folder == "learners":
        return valid_learner_file(stem, data)
    if folder == "rooms":
        return valid_room_file(stem, data)
    if folder == "lessons":
        return (
            bool(re.fullmatch(r"c-[0-9a-f]{12}", stem))
            and isinstance(data, dict)
            and data.get("id") == stem
            and all(isinstance(data.get(key, ""), str) for key in ("created", "updated"))
            and clean_lesson(data)[1] is None
        )
    return False


def read_backup(source):
    """ตรวจไฟล์สำรองทั้งก้อนก่อนแตะข้อมูลจริง  คืน (รายการที่ใช้ได้, ชื่อไฟล์ที่ข้าม)  ValueError ถ้าใช้ไม่ได้เลย"""
    try:
        with zipfile.ZipFile(source) as bundle:
            infos = [info for info in bundle.infolist() if not info.is_dir()]
            if len(infos) > 20000 or sum(info.file_size for info in infos) > MAX_BACKUP_CONTENT:
                raise ValueError("ไฟล์สำรองใหญ่เกินกำหนด")
            try:
                manifest = json.loads(bundle.read(BACKUP_MANIFEST))
            except KeyError:
                manifest = None
            if not isinstance(manifest, dict) or manifest.get("app") != APP_NAME:
                raise ValueError("ไฟล์นี้ไม่ใช่ไฟล์สำรองของ NetLab")
            items, skipped = [], []
            for info in infos:
                if info.filename == BACKUP_MANIFEST:
                    continue
                folder, _, file = info.filename.rpartition("/")
                try:
                    data = json.loads(bundle.read(info).decode("utf-8"))
                except (ValueError, RecursionError):
                    data = None
                if info.filename == ASSIGN_FILE.name and clean_assignments(data) is not None:
                    items.append(("", "", data))
                elif file.endswith(".json") and data is not None and valid_backup_item(folder, file[: -len(".json")], data):
                    items.append((folder, file[: -len(".json")], data))
                else:
                    skipped.append(info.filename)
            return items, skipped
    except (zipfile.BadZipFile, zlib.error, EOFError, RuntimeError, NotImplementedError, OSError) as exc:
        raise ValueError("เปิดไฟล์ไม่ได้ ไฟล์อาจเสียหายหรือไม่ใช่ .zip") from exc


def snapshot():
    """สำเนาข้อมูลปัจจุบันก่อนกู้คืน  คืนชื่อไฟล์"""
    BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
    file = BACKUPS_DIR / f"before-restore-{datetime.now():%Y%m%d-%H%M%S-%f}.zip"
    temp = file.with_suffix(".tmp")
    with open(temp, "wb") as fh:
        write_backup(fh)
    replace_file(temp, file)
    for old in sorted(BACKUPS_DIR.glob("before-restore-*.zip"))[:-MAX_SNAPSHOTS]:
        old.unlink(missing_ok=True)
    return file.name


def restore_backup(items):
    """แทนที่ของที่ชื่อเดียวกัน ของอื่นอยู่ครบ  คืนจำนวนที่กู้แยกตามชนิด"""
    counts = dict.fromkeys(("labs", "learners", "lessons", "trash", "rooms"), 0)
    with _write_lock:
        for folder, stem, data in items:
            if folder == "rooms":
                continue
            write_json(BACKUP_FOLDERS[folder] / f"{stem}.json" if folder else ASSIGN_FILE, data)
            if folder:
                counts[folder] += 1
    for folder, _, data in items:
        if folder == "rooms":
            rooms.restore(data)
            counts["rooms"] += 1
    return counts


# --------------------------------------------------------------------------------------
# HTTP Handler
# --------------------------------------------------------------------------------------
GZIP_TYPES = {".html", ".js", ".css", ".json", ".svg", ".ttf"}
GZIP_MIN_BYTES = 1000
_gzip_cache = {}  # path -> (etag, ข้อมูลที่บีบแล้ว)  มีเฉพาะไฟล์ใน public/ จึงไม่โตเรื่อย ๆ


def gzip_file(path):
    """คืน (etag, ข้อมูลที่บีบแล้ว)  ไฟล์เปลี่ยนเมื่อไรจะบีบใหม่เอง"""
    info = os.stat(path)
    etag = f'W/"{info.st_mtime_ns:x}-{info.st_size:x}"'
    cached = _gzip_cache.get(path)
    if cached and cached[0] == etag:
        return cached
    with open(path, "rb") as fh:
        cached = (etag, gzip.compress(fh.read(), 6, mtime=0))
    _gzip_cache[path] = cached
    return cached


class NetLabHandler(SimpleHTTPRequestHandler):
    server_version = f"{APP_NAME}/{APP_VERSION}"

    # กำหนด MIME เองกันปัญหา Windows registry ตั้ง .js เป็น text/plain
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon",
        "": "application/octet-stream",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    # ---------- ส่วนกลาง ----------
    def end_headers(self):
        # API ห้ามเก็บ  ส่วนไฟล์หน้าเว็บเก็บได้แต่ต้องถามก่อนใช้ทุกครั้ง (304) แก้ไฟล์แล้วจึงเห็นผลทันที
        is_api = urlparse(getattr(self, "path", "")).path.startswith("/api")
        self.send_header("Cache-Control", "no-store" if is_api else "no-cache")
        super().end_headers()

    def accepts_gzip(self):
        for item in (self.headers.get("Accept-Encoding") or "").lower().split(","):
            name, _, quality = item.partition(";")
            if name.strip() == "gzip":
                return quality.replace(" ", "") not in ("q=0", "q=0.0", "q=0.00", "q=0.000")
        return False

    def send_head(self):
        """ส่งไฟล์แบบบีบอัดเมื่อเบราว์เซอร์รับได้ กรณีอื่นใช้วิธีเดิมของ Python"""
        path = self.translate_path(self.path)
        if "\0" in path:
            self.send_error(HTTPStatus.NOT_FOUND, "Not found")
            return None
        if urlparse(self.path).path.endswith("/"):
            path = os.path.join(path, "index.html")
        if os.path.splitext(path)[1].lower() not in GZIP_TYPES or not self.accepts_gzip() or not os.path.isfile(path):
            return super().send_head()
        try:
            etag, body = gzip_file(path)
        except OSError:
            return super().send_head()
        fresh = etag in [x.strip() for x in (self.headers.get("If-None-Match") or "").split(",")]
        self.send_response(HTTPStatus.NOT_MODIFIED if fresh else HTTPStatus.OK)
        self.send_header("ETag", etag)
        self.send_header("Vary", "Accept-Encoding")
        if fresh:
            self.end_headers()
            return None
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        return io.BytesIO(body)

    def log_message(self, fmt, *args):
        stamp = datetime.now().strftime("%H:%M:%S")
        sys.stdout.write(f"[{stamp}] {self.client_address[0]} - {fmt % args}\n")
        sys.stdout.flush()

    def list_directory(self, path):
        # ปิดการแสดงรายชื่อไฟล์ในโฟลเดอร์
        self.send_error(HTTPStatus.NOT_FOUND, "Not found")
        return None

    def cookie_value(self, name):
        for item in (self.headers.get("Cookie") or "").split(";"):
            key, _, value = item.strip().partition("=")
            if key == name:
                return value
        return ""

    def make_cookie(self, name, value, path, days):
        secure = "; Secure" if (self.headers.get("X-Forwarded-Proto") or "").lower() == "https" else ""
        return f"{name}={value}; Path={path}; Max-Age={days * 86400}; HttpOnly; SameSite=Strict{secure}"

    def class_cookie(self):
        return [self.make_cookie(CLASS_COOKIE, classroom.token, "/api", CLASS_COOKIE_DAYS)] if classroom.token else []

    def send_json(self, status, payload, cookies=()):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        packed = len(body) >= GZIP_MIN_BYTES and self.accepts_gzip()
        if packed:
            body = gzip.compress(body, 5, mtime=0)
        self.send_response(status)
        if packed:
            self.send_header("Content-Encoding", "gzip")
        for cookie in cookies:
            self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def api_route(self):
        """คืนค่า (ส่วนของ path หลัง /api/) หรือ None ถ้าไม่ใช่ API"""
        path = urlparse(self.path).path
        if path == "/api" or path.startswith("/api/"):
            return path[len("/api/"):].strip("/") if path != "/api" else ""
        return None

    def read_json_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            raise ValueError("ไม่มีข้อมูลที่ส่งมา")
        if length > MAX_BODY_BYTES:
            raise OverflowError("ข้อมูลใหญ่เกินกำหนด (สูงสุด 5 MB)")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    # ---------- ความคืบหน้าผู้เรียน ----------
    def learner_name_or_error(self, route):
        name = clean_learner_name(route[len("learners/"):])
        if not name:
            self.send_json(
                HTTPStatus.BAD_REQUEST,
                {"ok": False, "error": "ชื่อผู้เรียนใช้ได้เฉพาะ ไทย อังกฤษ ตัวเลข เว้นวรรค _ - (ยาวไม่เกิน 40 ตัว)"},
            )
        return name

    def get_learner(self, route):
        name = self.learner_name_or_error(route)
        if not name:
            return None
        try:
            with _write_lock:  # Windows แทนที่ไฟล์ที่กำลังถูกอ่านไม่ได้
                data = load_learner(name)
        except (OSError, ValueError):
            return self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "อ่านไฟล์ความคืบหน้าไม่ได้"})
        return self.send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "exists": data is not None and not data.get("deleted"),
                "name": data.get("name", name) if data else name,
                "done": data["done"] if data else [],
                "epoch": data.get("epoch", "") if data else None,
                "passed": passed_times(data) if data else {},
            },
        )

    def put_learner(self, route):
        name = self.learner_name_or_error(route)
        if not name:
            return None
        try:
            body = self.read_json_body()
        except OverflowError as exc:
            return self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"ok": False, "error": str(exc)})
        except (ValueError, UnicodeDecodeError) as exc:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": f"JSON ไม่ถูกต้อง: {exc}"})
        problem = validate_progress(body)
        if problem:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": problem})
        try:
            data, reset = merge_learner(name, body["done"], body.get("epoch") or "", body.get("events", []))
        except OverflowError as exc:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
        except (OSError, ValueError) as exc:
            return self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": f"บันทึกไม่สำเร็จ: {exc}"})
        return self.send_json(HTTPStatus.OK, {
            "ok": True,
            "name": data.get("name", name),
            "done": data["done"],
            "passed": passed_times(data),
            "epoch": data.get("epoch", ""),
            "reset": reset,
            "deleted": bool(data.get("deleted")),
        })

    # ---------- ผู้สอน ----------
    def fail(self, status, text):
        self.send_json(status, {"ok": False, "error": text})

    def is_server_machine(self):
        """เปิดผ่าน localhost จากเครื่องเซิร์ฟเวอร์เอง (ตรวจ Host ด้วย กันเว็บอื่นหลอกให้เบราว์เซอร์เรียกแทน)"""
        address = ipaddress.ip_address(self.client_address[0].split("%")[0])
        address = getattr(address, "ipv4_mapped", None) or address
        host = urlparse("//" + (self.headers.get("Host") or "")).hostname
        return address.is_loopback and host in ("localhost", "127.0.0.1", "::1")

    def is_teacher(self):
        kind, _, token = (self.headers.get("Authorization") or "").partition(" ")
        return kind == "Bearer" and teacher.valid(token)

    def teacher_allowed(self):
        if self.is_teacher():
            return True
        self.fail(HTTPStatus.UNAUTHORIZED, "กรุณาเข้าใช้ด้วยรหัสผู้สอน")
        return False

    def client_key(self):
        """ใช้แยกผู้ใช้ตอนจำกัดการเดารหัส  IPv6 นับทั้งวง /64 เพราะเครื่องเดียวเปลี่ยนที่อยู่ในวงได้เรื่อย ๆ"""
        for raw in (self.headers.get(IP_HEADER) if IP_HEADER else None, self.client_address[0]):
            try:
                address = ipaddress.ip_address((raw or "").strip().split("%")[0])
            except ValueError:
                continue
            address = getattr(address, "ipv4_mapped", None) or address
            return str(address) if address.version == 4 else str(ipaddress.ip_network((address, 64), strict=False))
        return "unknown"

    # ---------- รหัสชั้นเรียน ----------
    def in_class(self):
        return not classroom.required() or classroom.valid(self.cookie_value(CLASS_COOKIE)) or self.is_teacher()

    def class_allowed(self, route):
        """API ทุกตัวต้องผ่านตรงนี้ ยกเว้นตัวที่ใช้ก่อนเข้าชั้นเรียน และของผู้สอนซึ่งตรวจรหัสผู้สอนเอง"""
        if route is None or route in ("health", "class", "teacher") or route.startswith("teacher/") or self.in_class():
            return True
        text = "กรุณาใส่รหัสชั้นเรียน" if classroom.code else "ผู้สอนยังไม่ได้ตั้งรหัสชั้นเรียน"
        self.send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": text, "needClass": True})
        return False

    def class_info(self):
        return self.send_json(HTTPStatus.OK, {
            "ok": True, "required": classroom.required(), "ready": bool(classroom.code), "allowed": self.in_class(),
        })

    def class_enter(self):
        body = self.json_object()
        if body is None:
            return None
        if not classroom.required():
            return self.send_json(HTTPStatus.OK, {"ok": True})
        if not classroom.code:
            return self.fail(HTTPStatus.CONFLICT, "ผู้สอนยังไม่ได้ตั้งรหัสชั้นเรียน")
        who = self.client_key()
        wait = class_limit.attempt(who)
        if wait:
            return self.fail(HTTPStatus.TOO_MANY_REQUESTS, f"มีการใส่รหัสผิดหลายครั้ง รออีก {wait} วินาที")
        if not classroom.matches(body.get("code")):
            return self.fail(HTTPStatus.FORBIDDEN, "รหัสชั้นเรียนไม่ถูกต้อง")
        class_limit.undo(who)
        return self.send_json(HTTPStatus.OK, {"ok": True}, self.class_cookie())

    def teacher_class(self):
        """ผู้สอนตั้ง เปลี่ยน หรือปิดรหัสชั้นเรียน"""
        if not self.teacher_allowed():
            return None
        body = self.json_object()
        if body is None:
            return None
        raw = body.get("code")
        code = classroom.clean(raw)
        if raw == "":
            if SETUP_CODE:
                return self.fail(HTTPStatus.BAD_REQUEST, "เซิร์ฟเวอร์นี้อยู่บนอินเทอร์เน็ต จึงปิดรหัสชั้นเรียนไม่ได้")
        elif not code:
            return self.fail(HTTPStatus.BAD_REQUEST, "รหัสชั้นเรียนใช้ ไทย อังกฤษ ตัวเลข _ - ยาว 6 ถึง 40 ตัว ห้ามเว้นวรรค")
        try:
            classroom.set_code(code)
        except OSError as exc:
            return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"บันทึกไม่สำเร็จ: {exc}")
        return self.send_json(HTTPStatus.OK, {"ok": True, "code": classroom.code, "online": bool(SETUP_CODE)}, self.class_cookie())

    def from_other_site(self):
        """เว็บอื่นสั่งเบราว์เซอร์ของผู้ใช้ให้ส่งคำขอมา  เบราว์เซอร์จะแนบ Origin ของเว็บนั้นมาเอง ปลอมไม่ได้"""
        site = self.headers.get("Sec-Fetch-Site")
        if site in ("cross-site", "same-site"):
            return True
        if site == "same-origin":
            return False  # เบราว์เซอร์ยืนยันเอง ไม่ต้องเทียบ Host ซึ่ง proxy ของโฮสต์อาจเปลี่ยน
        origin = self.headers.get("Origin")
        return origin is not None and urlparse(origin).netloc.lower() != (self.headers.get("Host") or "").lower()

    def write_allowed(self, needs_json):
        if self.from_other_site():
            self.fail(HTTPStatus.FORBIDDEN, "ไม่รับคำสั่งจากเว็บอื่น")
            return False
        if needs_json and not (self.headers.get("Content-Type") or "").startswith("application/json"):
            self.fail(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "ต้องส่งเป็น application/json")
            return False
        return True

    def json_object(self):
        """อ่าน body เป็น object หรือตอบข้อผิดพลาดแล้วคืน None"""
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self.fail(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "ต้องส่งเป็น application/json")
        try:
            body = self.read_json_body()
        except OverflowError as exc:
            return self.fail(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, str(exc))
        except (ValueError, UnicodeDecodeError):
            return self.fail(HTTPStatus.BAD_REQUEST, "JSON ไม่ถูกต้อง")
        if not isinstance(body, dict):
            return self.fail(HTTPStatus.BAD_REQUEST, "JSON ต้องเป็น object")
        return body

    def teacher_get(self, route):
        if route == "teacher":
            return self.send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "configured": teacher.configured(),
                    "canSetup": bool(SETUP_CODE) or self.is_server_machine(),
                    "needsCode": bool(SETUP_CODE),
                },
            )
        if route == "teacher/class":
            return self.teacher_allowed() and self.send_json(
                HTTPStatus.OK, {"ok": True, "code": classroom.code, "online": bool(SETUP_CODE)}
            )
        if route == "teacher/learners":
            return self.teacher_allowed() and self.send_json(HTTPStatus.OK, {"ok": True, "learners": list_learners()})
        if route == "teacher/rooms":
            return self.teacher_allowed() and self.send_json(HTTPStatus.OK, {"ok": True, "rooms": rooms.details()})
        if route == "teacher/data":
            return self.teacher_allowed() and self.send_json(HTTPStatus.OK, {"ok": True, "counts": data_counts()})
        if route == "teacher/backup":
            return self.teacher_allowed() and self.send_backup()
        return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบ API นี้")

    def send_backup(self):
        with tempfile.TemporaryFile() as fh:
            try:
                write_backup(fh)
            except OSError as exc:
                return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"สำรองข้อมูลไม่สำเร็จ: {exc}")
            size = fh.tell()
            fh.seek(0)
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Length", str(size))
            self.end_headers()
            shutil.copyfileobj(fh, self.wfile)
        return None

    def teacher_restore(self):
        if not self.teacher_allowed():
            return None
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= MAX_BACKUP_BYTES:
            return self.fail(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "ไฟล์สำรองต้องไม่ว่างและไม่เกิน 100 MB")
        with tempfile.TemporaryFile() as fh:
            while length > 0:
                chunk = self.rfile.read(min(length, 1024 * 1024))
                if not chunk:
                    return self.fail(HTTPStatus.BAD_REQUEST, "ได้รับไฟล์ไม่ครบ ลองอีกครั้ง")
                fh.write(chunk)
                length -= len(chunk)
            try:
                items, skipped = read_backup(fh)
            except ValueError as exc:
                return self.fail(HTTPStatus.BAD_REQUEST, str(exc))
        try:
            saved = snapshot()
        except OSError as exc:
            return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"ยังไม่ได้กู้คืน เพราะทำสำเนาของปัจจุบันไม่สำเร็จ: {exc}")
        try:
            counts = restore_backup(items)
        except OSError as exc:
            return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"กู้คืนได้บางส่วน ({exc}) ของเดิมอยู่ที่ data/backups/{saved}")
        return self.send_json(HTTPStatus.OK, {"ok": True, "counts": counts, "skipped": skipped, "snapshot": saved})

    def teacher_save_assignments(self):
        if not self.teacher_allowed():
            return None
        body = self.json_object()
        if body is None:
            return None
        rules = clean_assignments(body.get("lessons"))
        if rules is None:
            return self.fail(HTTPStatus.BAD_REQUEST, "คะแนนต้องเป็น 0 ถึง 1000 และส่งช้าต้องเป็น 0 ถึง 100%")
        try:
            with _write_lock:
                write_json(ASSIGN_FILE, rules)
        except OSError as exc:
            return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"บันทึกไม่สำเร็จ: {exc}")
        return self.send_json(HTTPStatus.OK, {"ok": True})

    def teacher_assign_rooms(self):
        if not self.teacher_allowed():
            return None
        body = self.json_object()
        if body is None:
            return None
        names, lesson, ops = body.get("rooms"), body.get("lesson"), clean_ops(body.get("ops"))
        if not isinstance(lesson, str) or not LESSON_ID_RE.match(lesson) or ops is None:
            return self.fail(HTTPStatus.BAD_REQUEST, "โจทย์ไม่ถูกต้อง")
        if not isinstance(names, list) or not 1 <= len(names) <= MAX_ROOMS or not all(isinstance(x, str) for x in names):
            return self.fail(HTTPStatus.BAD_REQUEST, "เลือกห้องอย่างน้อย 1 ห้อง")
        results = []
        for raw in names:
            name = clean_learner_name(raw)
            try:
                problem = rooms.assign(name, ops, lesson) if name else "ชื่อห้องใช้ได้เฉพาะ ไทย อังกฤษ ตัวเลข เว้นวรรค _ -"
            except OSError as exc:
                problem = f"บันทึกไม่สำเร็จ: {exc}"
            results.append({"name": name or raw[:60], "error": problem or ""})
        return self.send_json(HTTPStatus.OK, {"ok": True, "results": results})

    def teacher_save_lesson(self):
        if not self.teacher_allowed():
            return None
        body = self.json_object()
        if body is None:
            return None
        lesson_id = body.get("id") or ""
        if lesson_id and (not isinstance(lesson_id, str) or not re.fullmatch(r"c-[0-9a-f]{12}", lesson_id)):
            return self.fail(HTTPStatus.BAD_REQUEST, "รหัสโจทย์ไม่ถูกต้อง")
        lesson, problem = clean_lesson(body)
        if not problem:
            try:
                problem = save_lesson(lesson_id, lesson)
            except (OSError, ValueError) as exc:
                return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"บันทึกไม่สำเร็จ: {exc}")
        if problem:
            return self.fail(HTTPStatus.BAD_REQUEST, problem)
        return self.send_json(HTTPStatus.OK, {"ok": True})

    def teacher_delete_lesson(self, lesson_id):
        if not self.teacher_allowed():
            return None
        file = LESSONS_DIR / f"{lesson_id}.json"
        with _write_lock:
            if not re.fullmatch(r"c-[0-9a-f]{12}", lesson_id) or not file.is_file():
                return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบโจทย์นี้")
            file.unlink()
        return self.send_json(HTTPStatus.OK, {"ok": True})

    def teacher_welcome(self):
        """เข้าใช้สำเร็จ: ให้ token จำเบราว์เซอร์นี้ไว้ และเข้าชั้นเรียนให้ด้วย (ใช้ตอนเปิดดูห้อง)"""
        device = self.make_cookie(DEVICE_COOKIE, teacher.new_device(), "/api/teacher", DEVICE_COOKIE_DAYS)
        self.send_json(HTTPStatus.OK, {"ok": True, "token": teacher.open_session()}, [device, *self.class_cookie()])

    def teacher_post(self, route):
        if route == "teacher/class":
            return self.teacher_class()
        if route == "teacher/lessons":
            return self.teacher_save_lesson()
        if route == "teacher/assignments":
            return self.teacher_save_assignments()
        if route == "teacher/rooms":
            return self.teacher_assign_rooms()
        if route == "teacher/restore":
            return self.teacher_restore()
        if route.startswith("teacher/learners/"):
            return self.teacher_change_learner(route, deleted=False)
        action = route[len("teacher/"):]
        if action not in ("setup", "login", "password"):
            return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบ API นี้")
        if action == "password" and not self.teacher_allowed():
            return None
        body = self.json_object()
        if body is None:
            return None
        password = body.get("password")
        if not isinstance(password, str) or len(password) > 200:
            return self.fail(HTTPStatus.BAD_REQUEST, "กรุณาใส่รหัสผ่าน")
        if action == "login":
            # เบราว์เซอร์ที่ผู้สอนเคยเข้าใช้นับแยกจาก IP ผู้เรียนที่ใช้เน็ตเดียวกันจึงทำให้ผู้สอนถูกล็อกไม่ได้
            device = teacher.known_device(self.cookie_value(DEVICE_COOKIE))
            who = "device:" + device if device else self.client_key()
            wait = login_limit.attempt(who)
            if wait:
                return self.fail(HTTPStatus.TOO_MANY_REQUESTS, f"ใส่รหัสผิดหลายครั้ง รออีก {wait} วินาที")
            if not teacher.check(password):
                return self.fail(HTTPStatus.FORBIDDEN, "รหัสผ่านไม่ถูกต้อง")
            login_limit.clear(who)
            return self.teacher_welcome()
        if len(password) < MIN_PASSWORD:
            return self.fail(HTTPStatus.BAD_REQUEST, f"รหัสผ่านต้องยาวอย่างน้อย {MIN_PASSWORD} ตัว")
        if action == "setup" and teacher.configured():
            return self.fail(HTTPStatus.CONFLICT, "ตั้งรหัสไว้แล้ว")
        if action == "setup" and SETUP_CODE:
            who = self.client_key()
            wait = setup_limit.attempt(who)
            if wait:
                return self.fail(HTTPStatus.TOO_MANY_REQUESTS, f"ใส่รหัสผิดหลายครั้ง รออีก {wait} วินาที")
            setup_code = body.get("setupCode")
            if not isinstance(setup_code, str) or not same_text(setup_code.strip(), SETUP_CODE):
                return self.fail(HTTPStatus.FORBIDDEN, "รหัสตั้งค่าไม่ถูกต้อง")
            setup_limit.clear(who)
        elif action == "setup" and not self.is_server_machine():
            return self.fail(HTTPStatus.FORBIDDEN, "ตั้งรหัสครั้งแรกได้จากเครื่องที่รันเซิร์ฟเวอร์เท่านั้น (เปิดผ่าน http://localhost)")
        if not teacher.set_password(password, first=action == "setup"):
            return self.fail(HTTPStatus.CONFLICT, "ตั้งรหัสไว้แล้ว")
        return self.teacher_welcome()

    def teacher_change_learner(self, route, deleted):
        if not self.teacher_allowed():
            return None
        name = self.learner_name_or_error(route[len("teacher/"):])
        if not name:
            return None
        try:
            found = reset_learner(name, deleted)
        except (OSError, ValueError):
            return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, "อ่านหรือเขียนไฟล์ความคืบหน้าไม่ได้")
        if not found:
            return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบผู้เรียนคนนี้")
        return self.send_json(HTTPStatus.OK, {"ok": True, "name": name})

    # ---------- ห้องทำแล็บร่วมกัน ----------
    def room_name(self, raw):
        name = clean_learner_name(raw)
        if not name:
            self.fail(HTTPStatus.BAD_REQUEST, "ชื่อห้องใช้ได้เฉพาะ ไทย อังกฤษ ตัวเลข เว้นวรรค _ - (ยาวไม่เกิน 40 ตัว)")
        return name

    def room_write(self, route):
        parts = route.split("/")
        name = self.room_name(parts[1])
        if not name:
            return None
        if len(parts) > 3 or (len(parts) == 3 and parts[2] not in ("ops", "leave", "lesson")):
            return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบ API นี้")
        body = self.json_object()
        if body is None:
            return None
        if parts[-1] == "leave" and len(parts) == 3:
            room = rooms.get(name)
            if room:
                room.kick(str(body.get("client")))
            return self.send_json(HTTPStatus.OK, {"ok": True})
        lesson = body.get("lesson") or ""
        if not isinstance(lesson, str) or (lesson and not LESSON_ID_RE.match(lesson)):
            return self.fail(HTTPStatus.BAD_REQUEST, "รหัสบทเรียนไม่ถูกต้อง")
        if len(parts) == 3 and parts[2] == "lesson":
            room = rooms.get(name)
            if not room:
                return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบห้องนี้")
            room.set_lesson(str(body.get("client"))[:64], lesson)
            return self.send_json(HTTPStatus.OK, {"ok": True})
        ops = clean_ops(body.get("ops"))
        if ops is None:
            return self.fail(HTTPStatus.BAD_REQUEST, "ข้อมูลการเปลี่ยนแปลงไม่ถูกต้อง")
        if len(parts) == 2:
            try:
                room, problem = rooms.create(name, ops, lesson)
            except OSError as exc:
                return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"สร้างห้องไม่สำเร็จ: {exc}")
            if not room:
                return self.fail(HTTPStatus.CONFLICT, problem)
            return self.send_json(HTTPStatus.OK, {"ok": True, "name": room.name})
        room = rooms.get(name)
        if not room:
            return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบห้องนี้")
        rev = room.change(str(body.get("client"))[:64], ops, body.get("era"))
        if rev is None:
            return self.fail(HTTPStatus.BAD_REQUEST, "แล็บในห้องใหญ่เกินกำหนด")
        return self.send_json(HTTPStatus.OK, {"ok": True, "rev": rev})

    def room_events(self, route):
        parts = route.split("/")
        if len(parts) != 3 or parts[2] != "events":
            return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบ API นี้")
        name = self.room_name(parts[1])
        if not name:
            return None
        query = parse_qs(urlparse(self.path).query)
        client = query.get("client", [""])[0]
        if not CLIENT_ID_RE.match(client):
            return self.fail(HTTPStatus.BAD_REQUEST, "client ไม่ถูกต้อง")
        user = clean_learner_name(query.get("user", [""])[0]) or "ไม่ระบุชื่อ"
        room = rooms.get(name)
        inbox = room.join(client, user) if room else None
        if not inbox:
            return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบห้องนี้ หรือห้องเต็ม")
        self.close_connection = True
        try:
            self.connection.settimeout(ROOM_PING_SECONDS * 2)
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"retry: 2000\n\n")
            while True:
                try:
                    text = inbox.get(timeout=ROOM_PING_SECONDS)
                except queue.Empty:
                    text = ""
                if text is None or not self.in_class():  # ผู้สอนเปลี่ยนรหัสชั้นเรียนระหว่างที่อยู่ในห้อง
                    break
                if not text:
                    self.wfile.write(b": ping\n\n")
                    continue
                self.wfile.write(f"data: {text}\n\n".encode("utf-8"))
        except OSError:
            pass  # ปิดหน้าเว็บหรือเน็ตหลุด
        finally:
            room.leave(client, inbox)
        return None

    # ---------- HTTP methods ----------
    def do_GET(self):
        route = self.api_route()
        if route is None:
            return super().do_GET()
        if not self.class_allowed(route):
            return None

        if route == "class":
            return self.class_info()

        if route == "health":
            return self.send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "app": APP_NAME,
                    "version": APP_VERSION,
                    "time": datetime.now().isoformat(timespec="seconds"),
                },
            )

        if route == "labs":
            return self.send_json(HTTPStatus.OK, {"ok": True, "labs": list_labs()})

        if route.startswith("learners/"):
            return self.get_learner(route)

        if route == "teacher" or route.startswith("teacher/"):
            return self.teacher_get(route)

        if route == "lessons":
            return self.send_json(HTTPStatus.OK, {"ok": True, "lessons": list_lessons()})

        if route == "assignments":
            try:
                return self.send_json(HTTPStatus.OK, {"ok": True, "lessons": load_assignments()})
            except (OSError, ValueError):
                return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, "อ่านไฟล์กำหนดส่งไม่ได้")

        if route == "rooms":
            return self.send_json(HTTPStatus.OK, {"ok": True, "rooms": rooms.list()})

        if route.startswith("rooms/"):
            return self.room_events(route)

        if route == "trash":
            return self.send_json(HTTPStatus.OK, {"ok": True, "items": list_trash()})

        if route.startswith("labs/"):
            name = clean_lab_name(route[len("labs/"):])
            if not name:
                return self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "ชื่อแล็บไม่ถูกต้อง"})
            try:
                data = read_lab(name)
            except (OSError, ValueError):
                return self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "ไฟล์แล็บเสียหาย"})
            if data is None:
                return self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "ไม่พบแล็บนี้"})
            return self.send_json(HTTPStatus.OK, {"ok": True, "name": name, "lab": data})

        return self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "ไม่พบ API นี้"})

    def do_HEAD(self):
        if self.api_route() is not None:
            self.send_response(HTTPStatus.OK)
            self.end_headers()
            return None
        return super().do_HEAD()

    def do_PUT(self):
        route = self.api_route()
        if not self.write_allowed(needs_json=route is not None and route.startswith(("labs/", "learners/"))):
            return None
        if not self.class_allowed(route):
            return None
        if route == "class":
            return self.class_enter()
        if route is not None and route.startswith("trash/") and route.endswith("/restore"):
            try:
                name = restore_lab(unquote(route[len("trash/"):-len("/restore")]))
            except OSError as exc:
                return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"กู้คืนไม่สำเร็จ: {exc}")
            if not name:
                return self.fail(HTTPStatus.NOT_FOUND, "ไม่พบรายการนี้ในถังขยะ")
            return self.send_json(HTTPStatus.OK, {"ok": True, "name": name})
        if route is not None and route.startswith("learners/"):
            return self.put_learner(route)
        if route is not None and route.startswith("teacher/"):
            return self.teacher_post(route)
        if route is not None and route.startswith("rooms/"):
            return self.room_write(route)
        if route is None or not route.startswith("labs/"):
            return self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "ไม่พบ API นี้"})
        name = clean_lab_name(route[len("labs/"):])
        if not name:
            return self.send_json(
                HTTPStatus.BAD_REQUEST,
                {"ok": False, "error": "ชื่อแล็บใช้ได้เฉพาะ ไทย อังกฤษ ตัวเลข เว้นวรรค _ - (ยาวไม่เกิน 60 ตัว)"},
            )
        try:
            data = self.read_json_body()
        except OverflowError as exc:
            return self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"ok": False, "error": str(exc)})
        except (ValueError, UnicodeDecodeError) as exc:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": f"JSON ไม่ถูกต้อง: {exc}"})
        problem = validate_lab(data)
        if problem:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": problem})
        try:
            updated = save_lab(name, data)
        except OSError as exc:
            return self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": f"บันทึกไม่สำเร็จ: {exc}"})
        return self.send_json(HTTPStatus.OK, {"ok": True, "name": name, "updated": updated})

    def do_POST(self):
        return self.do_PUT()

    def do_DELETE(self):
        route = self.api_route()
        if not self.write_allowed(needs_json=False):
            return None
        if not self.class_allowed(route):
            return None
        if route is not None and route.startswith("teacher/learners/"):
            return self.teacher_change_learner(route, deleted=True)
        if route is not None and route.startswith("teacher/lessons/"):
            return self.teacher_delete_lesson(route[len("teacher/lessons/"):])
        if route is not None and route.startswith("rooms/"):
            name = self.room_name(route[len("rooms/"):])
            problem = rooms.remove(name) if name else None
            if problem:
                return self.fail(HTTPStatus.CONFLICT, problem)
            return self.send_json(HTTPStatus.OK, {"ok": True}) if name else None
        if route is None or not route.startswith("labs/"):
            return self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "ไม่พบ API นี้"})
        name = clean_lab_name(route[len("labs/"):])
        if not name:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "ชื่อแล็บไม่ถูกต้อง"})
        try:
            found = trash_lab(name)
        except OSError as exc:
            return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, f"ลบไม่สำเร็จ: {exc}")
        if not found:
            return self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "ไม่พบแล็บนี้"})
        return self.send_json(HTTPStatus.OK, {"ok": True, "name": name})


# --------------------------------------------------------------------------------------
# Server: ฟังทุก IP (dual-stack) และเลือก port อัตโนมัติ
# --------------------------------------------------------------------------------------
class _BaseServer(ThreadingHTTPServer):
    daemon_threads = True
    # บน Windows ถ้าเปิด SO_REUSEADDR จะทำให้ 2 โปรแกรมจอง port เดียวกันได้ จึงปิดไว้
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        # ข้าม socket.getfqdn() ของ HTTPServer ซึ่งช้ามากบน Windows
        socketserver.TCPServer.server_bind(self)
        self.server_name = "localhost"
        self.server_port = self.socket.getsockname()[1]


class DualStackServer(_BaseServer):
    """ฟังทั้ง IPv6 และ IPv4 ทุก IP บน socket เดียว"""

    address_family = socket.AF_INET6

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except (AttributeError, OSError):
            pass
        super().server_bind()


class IPv4Server(_BaseServer):
    address_family = socket.AF_INET


def create_server(port):
    """พยายามเปิดแบบ dual-stack ก่อน ถ้าเครื่องไม่รองรับ IPv6 ค่อยใช้ IPv4 ทุก IP"""
    try:
        return DualStackServer(("::", port), NetLabHandler)
    except OSError as exc:
        if is_port_in_use(exc):
            raise
    return IPv4Server(("0.0.0.0", port), NetLabHandler)


def is_port_in_use(exc):
    return exc.errno in (errno.EADDRINUSE, errno.EACCES, 10048, 10013)


def read_last_port():
    try:
        value = int(PORT_FILE.read_text(encoding="utf-8").strip())
        if 1 <= value <= 65535:
            return value
    except (OSError, ValueError):
        pass
    return None


def write_last_port(port):
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        PORT_FILE.write_text(str(port), encoding="utf-8")
    except OSError:
        pass


def requested_port(cli_port):
    if cli_port:
        return cli_port, True
    for key in ("NETLAB_PORT", "PORT"):
        value = os.environ.get(key, "").strip()
        if value.isdigit() and 1 <= int(value) <= 65535:
            return int(value), True
    return read_last_port(), False


def start_server(cli_port):
    port, explicit = requested_port(cli_port)
    if port:
        try:
            return create_server(port)
        except OSError as exc:
            if explicit:
                print(f"! เปิด port {port} ไม่ได้ ({exc.strerror or exc}) -> จะเลือก port ว่างให้อัตโนมัติแทน")
    # port 0 = ให้ระบบปฏิบัติการเลือก port ที่ว่างอยู่
    return create_server(0)


def local_ipv4_addresses():
    found = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.add(info[4][0])
    except OSError:
        pass
    try:
        # UDP connect ไม่ได้ส่งข้อมูลออกไปจริง แค่ให้ OS บอกว่า IP ไหนคือขาออกหลัก
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.connect(("10.254.254.254", 1))
            found.add(probe.getsockname()[0])
        finally:
            probe.close()
    except OSError:
        pass
    return sorted(ip for ip in found if not ip.startswith("127.") and not ip.startswith("169.254."))


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except AttributeError:
        pass

    parser = argparse.ArgumentParser(description="NetLab server (รับทุก IP, port อัตโนมัติ)")
    parser.add_argument("port_pos", nargs="?", type=int, help="port ที่ต้องการ (ไม่ใส่ = อัตโนมัติ)")
    parser.add_argument("--port", type=int, help="port ที่ต้องการ (ไม่ใส่ = อัตโนมัติ)")
    parser.add_argument("--no-browser", action="store_true", help="ไม่ต้องเปิดเบราว์เซอร์อัตโนมัติ")
    args = parser.parse_args()

    if not (PUBLIC_DIR / "index.html").is_file():
        print(f"! ไม่พบไฟล์หน้าเว็บที่ {PUBLIC_DIR / 'index.html'}")
        sys.exit(1)
    if SETUP_CODE and len(SETUP_CODE) < MIN_SETUP_CODE:
        print(f"! NETLAB_SETUP_CODE ต้องยาวอย่างน้อย {MIN_SETUP_CODE} ตัว")
        sys.exit(1)
    LABS_DIR.mkdir(parents=True, exist_ok=True)

    httpd = start_server(args.port or args.port_pos)
    port = httpd.server_port
    write_last_port(port)
    stack = "IPv4 + IPv6" if isinstance(httpd, DualStackServer) else "IPv4"

    print("=" * 60)
    print(f"  {APP_NAME} v{APP_VERSION} พร้อมใช้งานแล้ว  (รับทุก IP: {stack}, port {port})")
    print("=" * 60)
    print(f"  เครื่องนี้       : http://localhost:{port}")
    for ip in local_ipv4_addresses():
        print(f"  เครื่องอื่นในวง : http://{ip}:{port}")
    print("-" * 60)
    print("  กด Ctrl+C เพื่อปิดเซิร์ฟเวอร์")
    print("=" * 60)
    sys.stdout.flush()

    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(f"http://localhost:{port}")).start()

    try:
        httpd.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        print("\nกำลังปิดเซิร์ฟเวอร์...")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
