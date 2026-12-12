package com.mafat.logistics

import com.google.firebase.firestore.DocumentSnapshot
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Roles, statuses and labels — same meaning as the web core v0.1. */
object L {
    val ROLES = linkedMapOf("superadmin" to "מנהל-על", "domain_manager" to "מנהל תחום", "soldier" to "איש מדור")
    val STATUS = linkedMapOf(
        "new" to "חדשה", "in_progress" to "בטיפול", "pending_approval" to "ממתינה לאישור",
        "returned" to "הוחזרה לתיקון", "done" to "הושלמה", "rejected" to "נדחתה", "cancelled" to "בוטלה",
    )
    val URGENCY = linkedMapOf("normal" to "רגילה", "high" to "גבוהה", "urgent" to "דחופה", "critical" to "קריטית")
    val HOURS = mapOf("critical" to 4, "urgent" to 8, "high" to 24, "normal" to 72)
    val OPEN = setOf("new", "in_progress", "pending_approval", "returned")
    val NEED_NOTE = setOf("returned", "rejected", "cancelled")
    val ZONE: ZoneId = ZoneId.of("Asia/Jerusalem")
    val DAY: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM/yyyy")
    val DAY_SHORT: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM")
    val HM: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    /** Stored formats: "HH:mm" and "yyyy-MM-ddTHH:mm" (matches the server rules). */
    fun timeStr(t: LocalTime?): String? = t?.format(HM)
    fun dlStr(d: LocalDateTime?): String? = d?.let { it.toLocalDate().toString() + "T" + it.toLocalTime().format(HM) }
    fun today(): LocalDate = LocalDate.now(ZONE)
    fun dayLabel(d: LocalDate): String = when (d) {
        today() -> "היום"
        today().plusDays(1) -> "מחר"
        else -> d.format(DAY)
    }
}

data class User(
    val id: String, val username: String, val name: String, val role: String,
    val active: Boolean, val domainIds: List<String>, val photo: String? = null, val deleted: Boolean = false,
) {
    val isSuper get() = role == "superadmin"
    val isManager get() = role == "domain_manager"
    val isStaff get() = isSuper || isManager

    companion object {
        fun of(d: DocumentSnapshot) = User(
            d.id, d.getString("username").orEmpty(), d.getString("name").orEmpty(),
            d.getString("role") ?: "soldier", d.getBoolean("active") ?: false,
            (d.get("domainIds") as? List<*>)?.filterIsInstance<String>() ?: emptyList(),
            d.getString("photo"), d.getBoolean("deleted") ?: false,
        )
    }
}

data class Domain(val id: String, val name: String, val parentId: String?, val path: List<String>, val hidden: Boolean) {
    val level get() = path.size

    companion object {
        fun of(d: DocumentSnapshot) = Domain(
            d.id, d.getString("name").orEmpty(), d.getString("parentId"),
            (d.get("path") as? List<*>)?.filterIsInstance<String>() ?: listOf(d.id), d.getBoolean("hidden") ?: false,
        )
    }
}

data class Task(
    val id: String, val title: String, val description: String, val domainId: String,
    val urgency: String, val status: String, val requiresApproval: Boolean,
    val creatorId: String, val assigneeId: String?, val startDate: LocalDate?,
    val note: String, val created: Long, val updated: Long, val intakeId: String?,
    val startTime: LocalTime? = null, val deadline: LocalDateTime? = null,
    val vehicleId: String? = null, val fuel: String? = null, val staffTask: Boolean = false, val fuelFor: String? = null,
    val p: List<String?> = listOf(null, null, null, null),
) {
    val open get() = status in L.OPEN

    /** When the task becomes active: its date (and hour, if set), or 0 = right away. */
    val startMs: Long get() = startDate?.atTime(startTime ?: LocalTime.MIDNIGHT)?.atZone(L.ZONE)?.toInstant()?.toEpochMilli() ?: 0L
    val deadlineMs: Long? get() = deadline?.atZone(L.ZONE)?.toInstant()?.toEpochMilli()

    /** A task whose date/hour has not arrived yet. */
    val scheduled get() = open && startDate != null && startMs > System.currentTimeMillis()

    /** SLA clock starts at the later of creation and the task's start; it ends at the deadline
     *  if a manager set one, otherwise after the default hours for the urgency. */
    fun slaPct(): Int {
        val start = maxOf(created, startMs)
        val end = if (open) System.currentTimeMillis() else updated
        val dl = deadlineMs
        if (dl != null) {
            if (dl <= start) return if (end >= dl) 100 else 0
            return if (end <= start) 0 else ((end - start) * 100.0 / (dl - start)).toInt()
        }
        if (end <= start) return 0
        val h = L.HOURS[urgency] ?: 72
        return ((end - start) / 36000.0 / h).toInt()
    }

    fun sla(): String {
        if (scheduled) return "scheduled"
        val p = slaPct()
        return when { p >= 100 -> "breach"; p >= 80 -> "warn80"; p >= 50 -> "warn50"; else -> "ok" }
    }

    /** Start date + hour, for display. */
    fun startLabel(): String = startDate?.let { L.dayLabel(it) + (startTime?.let { t -> " " + t.format(L.HM) } ?: "") } ?: "מיידי"
    fun deadlineLabel(): String = deadline?.let { L.dayLabel(it.toLocalDate()) + " " + it.toLocalTime().format(L.HM) } ?: ""

    companion object {
        fun of(d: DocumentSnapshot) = Task(
            d.id, d.getString("title").orEmpty(), d.getString("description").orEmpty(), d.getString("domainId").orEmpty(),
            d.getString("urgency") ?: "normal", d.getString("status") ?: "new", d.getBoolean("requiresApproval") ?: false,
            d.getString("creatorId").orEmpty(), d.getString("assigneeId"),
            d.getString("startDate")?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
            d.getString("note").orEmpty(), ms(d, "created"), ms(d, "updated"), d.getString("intakeId"),
            d.getString("startTime")?.let { runCatching { LocalTime.parse(it) }.getOrNull() },
            d.getString("deadline")?.let { runCatching { LocalDateTime.parse(it) }.getOrNull() },
            d.getString("vehicleId"), d.getString("fuel"), d.getBoolean("staffTask") ?: false, d.getString("fuelFor"),
            (0..3).map { d.getString("p$it") },
        )
    }
}

data class Intake(
    val id: String, val title: String, val details: String, val source: String, val domainId: String,
    val status: String, val createdBy: String, val created: Long, val decisionNote: String, val taskId: String?,
) {
    companion object {
        fun of(d: DocumentSnapshot) = Intake(
            d.id, d.getString("title").orEmpty(), d.getString("details").orEmpty(), d.getString("source").orEmpty(),
            d.getString("domainId").orEmpty(), d.getString("status") ?: "new", d.getString("createdBy").orEmpty(),
            ms(d, "created"), d.getString("decisionNote").orEmpty(), d.getString("taskId"),
        )
    }
}

data class AuditRow(
    val id: String, val ts: Long, val uid: String, val action: String, val entity: String,
    val entityId: String, val before: String, val after: String, val result: String,
) {
    companion object {
        fun of(d: DocumentSnapshot) = AuditRow(
            d.id, ms(d, "ts"), d.getString("uid").orEmpty(), d.getString("action").orEmpty(), d.getString("entity").orEmpty(),
            d.getString("entityId").orEmpty(), d.getString("before").orEmpty(), d.getString("after").orEmpty(),
            d.getString("result") ?: "ok",
        )
    }
}

fun ms(d: DocumentSnapshot, f: String): Long = d.getTimestamp(f)?.toDate()?.time ?: 0L

fun fmtTime(ms: Long): String =
    if (ms == 0L) "" else DateTimeFormatter.ofPattern("dd/MM HH:mm").format(Instant.ofEpochMilli(ms).atZone(L.ZONE))

data class Vehicle(val id: String, val name: String, val plate: String, val code: String, val fuelCode: String, val active: Boolean) {
    val label get() = "$name · $plate"

    companion object {
        fun of(d: DocumentSnapshot) = Vehicle(
            d.id, d.getString("name").orEmpty(), d.getString("plate").orEmpty(), d.getString("code").orEmpty(),
            d.getString("fuelCode").orEmpty(), d.getBoolean("active") ?: true,
        )
    }
}

data class TaskFile(val id: String, val name: String, val data: String, val by: String, val created: Long) {
    companion object {
        fun of(d: DocumentSnapshot) = TaskFile(d.id, d.getString("name").orEmpty(), d.getString("data").orEmpty(), d.getString("by").orEmpty(), ms(d, "created"))
    }
}

val FUEL = linkedMapOf("ok" to "מעל חצי מיכל", "refueled" to "תודלק", "low" to "חסר דלק")
