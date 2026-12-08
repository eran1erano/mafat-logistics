package com.mafat.logistics

import com.google.firebase.firestore.DocumentSnapshot
import java.time.Instant
import java.time.LocalDate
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
    fun today(): LocalDate = LocalDate.now(ZONE)
    fun dayLabel(d: LocalDate): String = when (d) {
        today() -> "היום"
        today().plusDays(1) -> "מחר"
        else -> d.format(DAY)
    }
}

data class User(
    val id: String, val username: String, val name: String, val role: String,
    val active: Boolean, val domainIds: List<String>,
) {
    val isSuper get() = role == "superadmin"
    val isManager get() = role == "domain_manager"
    val isStaff get() = isSuper || isManager

    companion object {
        fun of(d: DocumentSnapshot) = User(
            d.id, d.getString("username").orEmpty(), d.getString("name").orEmpty(),
            d.getString("role") ?: "soldier", d.getBoolean("active") ?: false,
            (d.get("domainIds") as? List<*>)?.filterIsInstance<String>() ?: emptyList(),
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
) {
    val open get() = status in L.OPEN

    /** A task whose date has not arrived yet. */
    val scheduled get() = open && startDate != null && startDate.isAfter(L.today())

    /** SLA clock starts at the later of creation and the start of the task's date. */
    fun slaPct(): Int {
        val startOfDay = startDate?.atStartOfDay(L.ZONE)?.toInstant()?.toEpochMilli() ?: 0L
        val start = maxOf(created, startOfDay)
        val end = if (open) System.currentTimeMillis() else updated
        if (end <= start) return 0
        val h = L.HOURS[urgency] ?: 72
        return ((end - start) / 36000.0 / h).toInt()
    }

    fun sla(): String {
        if (scheduled) return "scheduled"
        val p = slaPct()
        return when { p >= 100 -> "breach"; p >= 80 -> "warn80"; p >= 50 -> "warn50"; else -> "ok" }
    }

    companion object {
        fun of(d: DocumentSnapshot) = Task(
            d.id, d.getString("title").orEmpty(), d.getString("description").orEmpty(), d.getString("domainId").orEmpty(),
            d.getString("urgency") ?: "normal", d.getString("status") ?: "new", d.getBoolean("requiresApproval") ?: false,
            d.getString("creatorId").orEmpty(), d.getString("assigneeId"),
            d.getString("startDate")?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
            d.getString("note").orEmpty(), ms(d, "created"), ms(d, "updated"), d.getString("intakeId"),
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
