package com.mafat.logistics

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import java.time.LocalDate

// ---------------------------------------------------------------- tasks

fun statusColor(s: String) = when (s) {
    "done" -> C.ok; "pending_approval" -> C.wa; "returned", "rejected" -> C.er; "cancelled" -> C.mut; else -> C.gl
}

fun urgencyColor(u: String) = when (u) { "critical" -> C.er; "urgent" -> C.wa; "high" -> C.gl; else -> C.mut }

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TaskTags(st: St, t: Task) = FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
    Tag(L.URGENCY[t.urgency] ?: t.urgency, urgencyColor(t.urgency))
    if (t.scheduled) Tag("מתוכננת · " + t.startLabel(), C.blue)
    else Tag(L.STATUS[t.status] ?: t.status, statusColor(t.status))
    if (t.open && !t.scheduled) when (t.sla()) {
        "breach" -> Tag(if (t.deadline != null) "באיחור" else "חריגה ${t.slaPct()}%", C.er)
        "warn80", "warn50" -> Tag("זמן טיפול ${t.slaPct()}%", C.wa)
        else -> Tag("תקין ${t.slaPct()}%", C.ok)
    }
    if (!t.scheduled && t.startDate != null && t.open) Tag("תאריך: " + t.startDate.format(L.DAY_SHORT) + (t.startTime?.let { " " + it.format(L.HM) } ?: ""))
    if (t.deadline != null && t.open) Tag("דד ליין: " + t.deadlineLabel(), if (t.sla() == "breach") C.er else C.gold)
    if (t.staffTask) Tag("משימת סגל", C.blue)
    st.veh(t.vehicleId)?.let { Tag("רכב: " + it.label, C.gl) }
    t.fuel?.let { Tag("דלק: " + (FUEL[it] ?: it), if (it == "low") C.wa else C.ok) }
    if (t.checklist.isNotEmpty()) Tag("שלבים ${t.checklist.count { it.done }}/${t.checklist.size}", if (t.checklist.all { it.done }) C.ok else C.mut)
    if (t.outstanding.isNotEmpty()) Tag("ציוד בחוץ: ${t.outstanding.size}" + (t.loan?.name?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""),
        if (t.loan?.due?.isBefore(L.today()) == true) C.er else C.blue)
    if (t.recurringId != null) Tag("חוזרת", C.mut)
}

/** The deadline must be after the task's start and not in the past. Null = OK. */
fun deadlineError(day: LocalDate?, time: java.time.LocalTime?, dl: java.time.LocalDateTime?): String? {
    if (dl == null) return null
    val start = (day ?: L.today()).atTime(time ?: java.time.LocalTime.MIDNIGHT)
    return when {
        dl.isBefore(java.time.LocalDateTime.now(L.ZONE)) -> "הדד ליין כבר עבר"
        !dl.isAfter(start) -> "הדד ליין חייב להיות אחרי מועד ההתחלה"
        else -> null
    }
}

@Composable
fun TaskCard(st: St, t: Task) {
    var open by remember { mutableStateOf(false) }
    val accent = when {
        t.scheduled -> C.blue
        !t.open -> statusColor(t.status)
        t.sla() == "breach" -> C.er
        t.sla().startsWith("warn") -> C.wa
        else -> C.gold
    }
    Card(onClick = { open = true }, accent = accent) {
        Text(t.title, color = C.ink, fontWeight = FontWeight.Medium, fontSize = 16.sp)
        Muted(st.dn(t.domainId) + (st.un(t.assigneeId).takeIf { it.isNotBlank() }?.let { " · מבצע: $it" } ?: " · ללא מבצע"))
        Gap(6); TaskTags(st, t)
        TaskActions(st, t)
    }
    if (open) TaskDialog(st, t) { open = false }
}

/** Status buttons, same rules as the web version (and enforced again by the server rules). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TaskActions(st: St, t: Task) {
    val me = st.me ?: return
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var askNote by remember { mutableStateOf<Pair<String, String>?>(null) }
    var askFuel by remember { mutableStateOf<String?>(null) }
    var postpone by remember { mutableStateOf(false) }
    val btns = mutableListOf<Triple<String, String, Boolean>>() // to, label, primary
    val s = t.status
    val manage = canManage(me, t)
    if (t.assigneeId == me.id && (!me.isStaff || t.staffTask || !manage)) {
        if (s == "new" || s == "returned") btns += Triple("in_progress", "התחלת טיפול", true)
        if (s == "in_progress") btns += if (t.requiresApproval) Triple("pending_approval", "שליחה לאישור", true) else Triple("done", "סימון כהושלמה", true)
    }
    if (manage) {
        if (s == "pending_approval") { btns += Triple("done", "אישור", true); btns += Triple("returned", "החזרה לתיקון", false) }
        if (s in L.OPEN) { btns += Triple("done", "השלמה", false); btns += Triple("rejected", "דחייה", false); btns += Triple("cancelled", "ביטול", false) }
        if (s in L.OPEN && s != "pending_approval") btns += Triple("postpone", "העברה ליום אחר", false)
    }
    if (btns.isEmpty()) return
    Gap(8)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        btns.distinctBy { it.first to it.second }.forEach { (to, label, primary) ->
            val go = {
                when {
                    to == "postpone" -> postpone = true
                    to in L.NEED_NOTE -> askNote = to to label
                    // finishing a vehicle task: fuel report first (an approval of an already reported task skips it)
                    t.vehicleId != null && to in setOf("done", "pending_approval") && t.fuel == null -> askFuel = to
                    else -> scope.act(ctx, st, "הסטטוס עודכן") { Repo.moveTask(t, to, "") }
                }
            }
            if (primary) GoldButton(label) { go() } else DarkButton(label) { go() }
        }
    }
    askFuel?.let { to ->
        val v = st.veh(t.vehicleId)
        FuelDialog(v, { askFuel = null }) { f, km ->
            askFuel = null
            scope.act(ctx, st, if (f == "low") "הסטטוס עודכן. נפתחה משימת השלמת דלק למחר" else "הסטטוס עודכן") { Repo.finishVehicle(t, to, f, v, km) }
        }
    }
    if (postpone) PostponeDialog(t, { postpone = false }) { day, reason ->
        postpone = false
        scope.act(ctx, st, "המשימה הועברה ל־" + day.format(L.DAY)) { Repo.postpone(t, day, reason) }
    }
    askNote?.let { (to, label) ->
        NoteDialog("$label – נימוק (חובה)", { askNote = null }) { n ->
            askNote = null
            scope.act(ctx, st, "הסטטוס עודכן") { Repo.moveTask(t, to, n) }
        }
    }
}

@Composable
fun NoteDialog(title: String, close: () -> Unit, label: String = "נימוק", ok: (String) -> Unit) {
    var n by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text(title, color = C.gl, fontSize = 17.sp) },
        text = { Field(label, n, { n = it }, lines = 3) },
        confirmButton = { TextButton({ if (n.isNotBlank()) ok(n.trim()) }) { Text("אישור") } },
        dismissButton = { TextButton(close) { Text("ביטול") } },
    )
}

@Composable
fun Line(k: String, v: String) {
    if (v.isBlank()) return
    Row(Modifier.padding(vertical = 2.dp)) {
        Text("$k: ", color = C.mut, fontSize = 14.sp)
        Text(v, color = C.ink, fontSize = 14.sp)
    }
}

/** Task details, editing of date / assignee / urgency for managers, and the task's history. */
@Composable
fun TaskDialog(st: St, t: Task, close: () -> Unit) {
    val me = st.me!!
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val canEdit = canManage(me, t) && t.open
    var veh by remember { mutableStateOf(t.vehicleId) }
    var date by remember { mutableStateOf(t.startDate) }
    var time by remember { mutableStateOf(t.startTime) }
    var dl by remember { mutableStateOf(t.deadline) }
    var who by remember { mutableStateOf(t.assigneeId) }
    var urg by remember { mutableStateOf(t.urgency) }
    var hist by remember { mutableStateOf<List<AuditRow>?>(null) }
    LaunchedEffect(t.id) { if (me.isStaff) hist = runCatching { Repo.taskHistory(t.id) }.getOrNull() }
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text(t.title, color = C.gl, fontSize = 18.sp) },
        text = {
            Column(Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState())) {
                TaskTags(st, t); Gap(8)
                if (t.description.isNotBlank()) { Text(t.description, color = C.ink); Gap(6) }
                Line("תחום", st.dn(t.domainId))
                Line("סטטוס", L.STATUS[t.status] ?: "")
                Line("תאריך ביצוע", t.startDate?.let { t.startLabel() + " · " + dow(it) } ?: "מיידי")
                Line("דד ליין", t.deadline?.let { t.deadlineLabel() + " · " + dow(it.toLocalDate()) } ?: "")
                Line("מבצע", st.un(t.assigneeId).ifBlank { "ללא" })
                if (t.staffTask) Line("סוג", "משימת סגל · ניתנה על ידי " + st.un(t.creatorId))
                VehicleInfo(st.veh(t.vehicleId))
                Line("דיווח דלק", FUEL[t.fuel] ?: "")
                if (t.fuelFor != null) Muted("נפתחה אוטומטית אחרי דיווח על חוסר דלק.", 12)
                Line("נוצרה", fmtTime(t.created) + (st.un(t.creatorId).takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""))
                Line("עודכנה", fmtTime(t.updated))
                Line("נדרש אישור מנהל", if (t.requiresApproval) "כן" else "")
                Line("נימוק אחרון", t.note)
                if (canEdit) {
                    Gap(10); HorizontalDivider(color = C.line); Gap(6)
                    H2("עריכה")
                    DateField("תאריך ביצוע", date) { date = it }
                    TimeField("שעת התחלה", time) { time = it }
                    DeadlineField(dl) { dl = it }
                    VehiclePicker(st, t.domainId, veh) { veh = it }
                    Picker("דחיפות", L.URGENCY.toList(), urg) { urg = it }
                    Picker("מבצע", listOf<Pair<String?, String>>(null to "ללא") + (if (t.staffTask) st.staffPeople() else st.assignable(st.dom(t.domainId))).map { it.id to it.name }, who) { who = it }
                    Gap(6)
                    GoldButton("שמירת שינויים", Modifier.fillMaxWidth()) {
                        val sd = date ?: if (time != null) L.today() else null
                        val err = deadlineError(sd, time, dl)
                        if (err != null) { toast(ctx, err); return@GoldButton }
                        val ch = mutableMapOf<String, Any?>()
                        if (sd != t.startDate) ch["startDate"] = sd?.toString()
                        if (time != t.startTime) ch["startTime"] = L.timeStr(time)
                        if (dl != t.deadline) ch["deadline"] = L.dlStr(dl)
                        if (veh != t.vehicleId) ch["vehicleId"] = veh
                        if (who != t.assigneeId) ch["assigneeId"] = who
                        if (urg != t.urgency) ch["urgency"] = urg
                        if (ch.isEmpty()) close() else { close(); scope.act(ctx, st, "המשימה עודכנה") { Repo.editTask(t, ch) } }
                    }
                }
                WorkSection(st, t)
                TaskFiles(st, t)
                hist?.takeIf { it.isNotEmpty() }?.let { h ->
                    Gap(10); HorizontalDivider(color = C.line); Gap(6)
                    H2("היסטוריה")
                    h.forEach { r ->
                        Text(fmtTime(r.ts) + " · " + st.un(r.uid).ifBlank { "?" } + " · " + actionName(r.action), color = C.mut, fontSize = 12.sp)
                    }
                }
            }
        },
        confirmButton = { TextButton(close) { Text("סגירה") } },
    )
}

fun actionName(a: String) = mapOf(
    "task.create" to "יצירת משימה", "task.status" to "שינוי סטטוס", "task.update" to "עריכת משימה",
    "intake.create" to "בקשה חדשה", "intake.approve" to "אישור בקשה", "intake.reject" to "דחיית בקשה",
    "user.create" to "יצירת משתמש", "user.update" to "עדכון משתמש", "domain.create" to "יצירת תחום",
    "domain.update" to "עדכון תחום", "user.replace" to "החלפת חשבון", "login" to "כניסה", "logout" to "יציאה", "password.change" to "החלפת סיסמה",
    "task.file" to "צירוף תמונה", "user.photo" to "תמונת פרופיל", "user.delete" to "מחיקת משתמש", "vehicle.create" to "הוספת רכב", "vehicle.update" to "עדכון רכב",
    "task.work" to "עדכון שלבים / ציוד", "template.create" to "שמירת תבנית", "recurring.create" to "כלל חוזר חדש", "recurring.update" to "עדכון כלל חוזר", "recurring.generate" to "פתיחת משימות חוזרות", "vehicle.log" to "רישום ביומן רכב",
)[a] ?: a

@Composable
fun NewTaskForm(st: St, staff: Boolean = false, done: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val doms = st.myDoms()
    var title by remember { mutableStateOf("") }
    var desc by remember { mutableStateOf("") }
    var dom by remember { mutableStateOf(doms.firstOrNull()?.id) }
    var urg by remember { mutableStateOf("normal") }
    var who by remember { mutableStateOf<String?>(null) }
    var date by remember { mutableStateOf<LocalDate?>(null) }
    var time by remember { mutableStateOf<java.time.LocalTime?>(null) }
    var dl by remember { mutableStateOf<java.time.LocalDateTime?>(null) }
    var veh by remember { mutableStateOf<String?>(null) }
    var appr by remember { mutableStateOf(false) }
    var checks by remember { mutableStateOf("") }
    var items by remember { mutableStateOf(listOf<Item>()) }
    var tpl by remember { mutableStateOf<String?>(null) }
    var saveTpl by remember { mutableStateOf(false) }
    Card {
        H2(if (staff) "משימת סגל חדשה" else "משימה חדשה")
        if (st.templates.isNotEmpty()) Picker("מתבנית (לא חובה)", listOf<Pair<String?, String>>(null to "ללא תבנית") + st.templates.map { it.id to it.name }, tpl) { id ->
            tpl = id
            st.templates.find { it.id == id }?.let { x ->
                title = x.title; desc = x.description; urg = x.urgency; appr = x.requiresApproval
                checks = x.checklist.joinToString("\n") { it.t }; items = x.items
            }
        }
        Field("כותרת", title, { title = it })
        Field("פירוט (לא חובה)", desc, { desc = it }, lines = 2)
        Picker("תחום", doms.map { it.id to st.dn(it.id) }, dom) { dom = it; if (!staff) who = null; veh = null }
        Picker("דחיפות", L.URGENCY.toList(), urg) { urg = it }
        if (staff) Picker("למי (איש סגל)", listOf<Pair<String?, String>>(null to "בחירה") + st.staffPeople().map { it.id to it.name + " · " + (L.ROLES[it.role] ?: "") }, who) { who = it }
        else Picker("מבצע", listOf<Pair<String?, String>>(null to "ללא") + st.assignable(st.dom(dom)).map { it.id to it.name }, who) { who = it }
        VehiclePicker(st, dom, veh) { veh = it }
        DateField("תאריך ביצוע", date) { date = it }
        TimeField("שעת התחלה", time) { time = it }
        DeadlineField(dl) { dl = it }
        Field("שלבי ביצוע (שורה לכל שלב, לא חובה)", checks, { checks = it }, lines = 3)
        ItemsEditor(items) { items = it }
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { appr = !appr }) {
            Checkbox(appr, { appr = it }, colors = CheckboxDefaults.colors(checkedColor = C.gold))
            Text("נדרש אישור מנהל לסגירה", color = C.ink)
        }
        GoldButton("יצירת משימה", Modifier.fillMaxWidth()) {
            val d = st.dom(dom)
            val err = deadlineError(date ?: L.today(), time, dl)
            if (title.isBlank() || d == null) toast(ctx, "חסרים כותרת או תחום")
            else if (staff && who == null) toast(ctx, "יש לבחור איש סגל")
            else if (st.isVehicleDom(dom) && veh == null && st.vehicles.any { it.active }) toast(ctx, "במשימת רכב יש לבחור רכב")
            else if (err != null) toast(ctx, err)
            else scope.act(ctx, st, if (date != null) "המשימה תוכננה ל־" + date!!.format(L.DAY) + (time?.let { " " + it.format(L.HM) } ?: "") else "המשימה נוצרה") {
                Repo.createTask(title, desc, d, urg, who, appr, date, startTime = time, deadline = dl, vehicleId = veh, staffTask = staff,
                    checklist = parseChecklist(checks), items = items); done()
            }
        }
        DarkButton("שמירה כתבנית", Modifier.fillMaxWidth()) { if (title.isBlank()) toast(ctx, "חסרה כותרת") else saveTpl = true }
    }
    if (saveTpl) NoteDialog("שמירה כתבנית", { saveTpl = false }, "שם התבנית (למשל: הקמת אירוע)") { n ->
        saveTpl = false
        scope.act(ctx, st, "התבנית נשמרה") { Repo.saveTemplate(n, title, desc, urg, appr, parseChecklist(checks), items) }
    }
}

@Composable
fun TasksScreen(st0: St) {
    val me = st0.me!!
    val st = st0
    var rec by remember { mutableStateOf(false) }
    if (rec) { RecurringScreen(st) { rec = false }; return }
    val mine = st.tasks.filter { !it.staffTask }
    var f by remember { mutableStateOf("active") }
    var adding by remember { mutableStateOf(false) }
    val active = mine.filter { it.open && !it.scheduled }
    val planned = mine.filter { it.scheduled }.sortedBy { it.startMs }
    val closed = mine.filter { !it.open }
    Page {
        H1("משימות")
        if (me.isStaff) {
            if (adding) NewTaskForm(st) { adding = false }
            else Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                GoldButton("+ משימה חדשה", Modifier.weight(1f)) { adding = true }
                DarkButton("משימות חוזרות · ${st.recurring.count { it.active }}") { rec = true }
            }
        }
        Chips {
            Chip("פעילות · ${active.size}", f == "active") { f = "active" }
            Chip("מתוכננות · ${planned.size}", f == "planned") { f = "planned" }
            Chip("סגורות · ${closed.size}", f == "closed") { f = "closed" }
            Chip("הכל · ${mine.size}", f == "all") { f = "all" }
        }
        when (f) {
            "planned" -> {
                if (planned.isEmpty()) Muted("אין משימות מתוכננות. אפשר לקבוע תאריך עתידי כשיוצרים משימה.")
                planned.groupBy { it.startDate!! }.forEach { (d, l) ->
                    Gap(6); Text(L.dayLabel(d) + " · " + dow(d), color = C.blue, fontWeight = FontWeight.Medium)
                    l.forEach { TaskCard(st, it) }
                }
            }
            else -> {
                val l = when (f) { "active" -> active; "closed" -> closed; else -> mine }
                if (l.isEmpty()) Muted("אין משימות להצגה.")
                l.forEach { TaskCard(st, it) }
            }
        }
    }
}

// ---------------------------------------------------------------- intake

@Composable
fun IntakeScreen(st: St) {
    val me = st.me!!
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val doms = st.myDoms().ifEmpty { st.doms.filter { !it.hidden } }
    var title by remember { mutableStateOf("") }
    var det by remember { mutableStateOf("") }
    var src by remember { mutableStateOf("") }
    var dom by remember { mutableStateOf(doms.firstOrNull()?.id) }
    var approving by remember { mutableStateOf<Intake?>(null) }
    var rejecting by remember { mutableStateOf<Intake?>(null) }
    Page {
        H1("תיבת קליטה")
        Card {
            H2("בקשה חדשה")
            Field("כותרת", title, { title = it })
            Field("פירוט", det, { det = it }, lines = 2)
            Field("מקור הבקשה (למשל: טלפון מאגף ב׳)", src, { src = it })
            Picker("תחום", doms.map { it.id to st.dn(it.id) }, dom) { dom = it }
            GoldButton("שליחה", Modifier.fillMaxWidth()) {
                val d = st.dom(dom)
                if (title.isBlank() || d == null) toast(ctx, "חסרים כותרת או תחום")
                else scope.act(ctx, st, "הבקשה נשלחה") { Repo.createIntake(title, det, src, d); title = ""; det = ""; src = "" }
            }
        }
        if (me.isStaff) {
            Gap(); H2("בקשות")
            if (st.intake.isEmpty()) Muted("אין בקשות.")
            st.intake.forEach { r ->
                Card(accent = when (r.status) { "approved" -> C.ok; "rejected" -> C.er; else -> C.wa }) {
                    Text(r.title, color = C.ink, fontWeight = FontWeight.Medium)
                    Muted(listOf(st.dn(r.domainId), r.source, fmtTime(r.created)).filter { it.isNotBlank() }.joinToString(" · "))
                    if (r.details.isNotBlank()) Text(r.details, color = C.ink, fontSize = 14.sp)
                    Gap(4)
                    Tag(mapOf("new" to "חדשה", "approved" to "אושרה", "rejected" to "נדחתה")[r.status] ?: r.status,
                        when (r.status) { "approved" -> C.ok; "rejected" -> C.er; else -> C.wa })
                    if (r.decisionNote.isNotBlank()) Muted("נימוק: " + r.decisionNote)
                    if (r.status == "new") Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        GoldButton("אישור והפיכה למשימה") { approving = r }
                        DarkButton("דחייה") { rejecting = r }
                    }
                }
            }
        }
    }
    approving?.let { r -> ApproveDialog(st, r) { approving = null } }
    rejecting?.let { r ->
        NoteDialog("נימוק דחייה (חובה)", { rejecting = null }) { n ->
            rejecting = null; scope.act(ctx, st, "הבקשה נדחתה") { Repo.rejectIntake(r, n) }
        }
    }
}

@Composable
fun ApproveDialog(st: St, r: Intake, close: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var urg by remember { mutableStateOf("normal") }
    var who by remember { mutableStateOf<String?>(null) }
    var date by remember { mutableStateOf<LocalDate?>(null) }
    var time by remember { mutableStateOf<java.time.LocalTime?>(null) }
    var dl by remember { mutableStateOf<java.time.LocalDateTime?>(null) }
    var veh by remember { mutableStateOf<String?>(null) }
    val d = st.dom(r.domainId)
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text("הפיכה למשימה", color = C.gl) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(r.title, color = C.ink, fontWeight = FontWeight.Medium)
                Picker("דחיפות", L.URGENCY.toList(), urg) { urg = it }
                Picker("מבצע", listOf<Pair<String?, String>>(null to "ללא") + st.assignable(d).map { it.id to it.name }, who) { who = it }
                DateField("תאריך ביצוע", date) { date = it }
                TimeField("שעת התחלה", time) { time = it }
                DeadlineField(dl) { dl = it }
                VehiclePicker(st, r.domainId, veh) { veh = it }
            }
        },
        confirmButton = {
            TextButton({
                val err = deadlineError(date ?: L.today(), time, dl)
                if (err != null) { toast(ctx, err); return@TextButton }
                close()
                if (d != null) scope.act(ctx, st, "נוצרה משימה") { Repo.approveIntake(r, d, urg, who, date, time, dl, veh) }
            }) { Text("אישור") }
        },
        dismissButton = { TextButton(close) { Text("ביטול") } },
    )
}

// ---------------------------------------------------------------- soldiers

@OptIn(ExperimentalLayoutApi::class)
// ---------------------------------------------------------------- admin (super-admin)

@Composable
fun AdminScreen(st: St) {
    var sub by remember { mutableStateOf("users") }
    Page {
        H1("ניהול")
        Chips {
            Chip("משתמשים", sub == "users") { sub = "users" }
            Chip("תחומים", sub == "domains") { sub = "domains" }
            Chip("רכבים", sub == "vehicles") { sub = "vehicles" }
            Chip("יומן פעילות", sub == "audit") { sub = "audit" }
        }
        when (sub) {
            "users" -> UsersAdmin(st)
            "domains" -> DomainsAdmin(st)
            "vehicles" -> VehiclesAdmin(st)
            else -> AuditView(st)
        }
    }
}

@Composable
fun UsersAdmin(st: St) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var un by remember { mutableStateOf("") }
    var pw by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("soldier") }
    val doms = st.doms.filter { !it.hidden }.sortedBy { st.dn(it.id) }
    var dom by remember { mutableStateOf<String?>(doms.firstOrNull()?.id) }
    var edit by remember { mutableStateOf<User?>(null) }
    var replace by remember { mutableStateOf<User?>(null) }
    var del by remember { mutableStateOf<User?>(null) }
    var photoFor by remember { mutableStateOf<User?>(null) }
    val upload = rememberPhotoUpload(320, 150_000) { _, data ->
        photoFor?.let { u -> scope.act(ctx, st, "התמונה עודכנה") { Repo.setPhoto(u, data) } }
    }
    Card {
        H2("משתמש חדש")
        Field("שם מלא", name, { name = it })
        Field("שם משתמש (אותיות באנגלית וספרות)", un, { un = it })
        PasswordField("סיסמה ראשונית (10 תווים לפחות)", pw) { pw = it }
        Picker("תפקיד", L.ROLES.toList(), role) { role = it }
        Picker("תחום", listOf<Pair<String?, String>>(null to "ללא") + doms.map { it.id to st.dn(it.id) }, dom) { dom = it }
        GoldButton("יצירה", Modifier.fillMaxWidth()) {
            when {
                name.isBlank() -> toast(ctx, "חסר שם")
                !Repo.validUsername(un) -> toast(ctx, "שם משתמש: 3 עד 32 תווים, אותיות באנגלית, ספרות, נקודה או מקף")
                pw.length < 10 -> toast(ctx, "הסיסמה קצרה מ־10 תווים")
                st.users.any { it.username == un.trim().lowercase() } -> toast(ctx, "שם המשתמש כבר קיים")
                else -> scope.act(ctx, st, "המשתמש נוצר") {
                    Repo.createUser(ctx, un, name, pw, role, listOfNotNull(dom)); name = ""; un = ""; pw = ""
                }
            }
        }
    }
    st.people.forEach { u ->
        Card(accent = if (u.active) C.gold else C.mut) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(u, 38); Box(Modifier.padding(4.dp))
                Text(u.name + if (u.active) "" else " (מושבת)", color = C.ink, fontWeight = FontWeight.Medium)
            }
            Muted(u.username + " · " + (L.ROLES[u.role] ?: u.role) + (u.domainIds.joinToString(", ") { st.dn(it) }.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""))
            if (u.id != st.me?.id) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                DarkButton("עריכה") { edit = u }
                if (u.active) DarkButton("החלפת חשבון") { replace = u }
                DarkButton(if (u.active) "השבתה" else "הפעלה", color = if (u.active) C.wa else C.ok) {
                    scope.act(ctx, st, if (u.active) "המשתמש הושבת" else "המשתמש הופעל") { Repo.updateUser(u, mapOf("active" to !u.active)) }
                }
            }
            if (u.id != st.me?.id) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                DarkButton("תמונה") { photoFor = u; upload() }
                DarkButton("מחיקה", color = C.er) { del = u }
            } else DarkButton("תמונה") { photoFor = u; upload() }
        }
    }
    del?.let { u ->
        val open = st.tasks.filter { it.assigneeId == u.id && it.open }
        AlertDialog(
            onDismissRequest = { del = null }, containerColor = C.card,
            title = { Text("מחיקת " + u.name, color = C.er) },
            text = {
                Column {
                    Text("המשתמש יוסר מהאפליקציה ולא יוכל להיכנס יותר. אי אפשר לבטל את זה.", color = C.ink)
                    Gap(6)
                    Muted("${open.size} משימות פתוחות שלו יישארו בלי מבצע, כדי שתקצה אותן מחדש. המשימות שביצע והיסטוריית הפעולות נשמרות עם השם שלו.", 13)
                }
            },
            confirmButton = { TextButton({ del = null; scope.act(ctx, st, "המשתמש נמחק") { Repo.deleteUser(u, open) } }) { Text("מחיקה", color = C.er) } },
            dismissButton = { TextButton({ del = null }) { Text("ביטול") } },
        )
    }
    replace?.let { u ->
        var nu by remember(u.id) { mutableStateOf(u.username + "2") }
        var np by remember(u.id) { mutableStateOf("") }
        val open = st.tasks.filter { it.assigneeId == u.id && it.open }
        AlertDialog(
            onDismissRequest = { replace = null }, containerColor = C.card,
            title = { Text("החלפת חשבון: " + u.name, color = C.gl) },
            text = {
                Column {
                    Muted("למי ששכח סיסמה. נפתח חשבון חדש עם אותו שם, תפקיד ותחומים, ${open.size} משימות פתוחות עוברות אליו, והחשבון הישן מושבת. שום דבר לא נמחק.", 13)
                    Field("שם משתמש חדש", nu, { nu = it })
                    PasswordField("סיסמה זמנית (10 תווים לפחות)", np) { np = it }
                    Muted("אחרי הכניסה הראשונה, החייל מחליף את הסיסמה במסך ההגדרות.", 12)
                }
            },
            confirmButton = {
                TextButton({
                    when {
                        !Repo.validUsername(nu) -> toast(ctx, "שם משתמש: 3 עד 32 תווים, אותיות באנגלית, ספרות, נקודה או מקף")
                        st.users.any { it.username == nu.trim().lowercase() } -> toast(ctx, "שם המשתמש כבר קיים")
                        np.length < 10 -> toast(ctx, "הסיסמה קצרה מ־10 תווים")
                        else -> { replace = null; scope.act(ctx, st, "החשבון הוחלף. שם המשתמש החדש: " + nu.trim().lowercase()) { Repo.replaceAccount(ctx, u, nu, np, open) } }
                    }
                }) { Text("החלפה") }
            },
            dismissButton = { TextButton({ replace = null }) { Text("ביטול") } },
        )
    }
    edit?.let { u ->
        var r by remember(u.id) { mutableStateOf(u.role) }
        var d by remember(u.id) { mutableStateOf(u.domainIds.firstOrNull()) }
        var n by remember(u.id) { mutableStateOf(u.name) }
        AlertDialog(
            onDismissRequest = { edit = null }, containerColor = C.card,
            title = { Text("עריכת " + u.name, color = C.gl) },
            text = {
                Column {
                    Field("שם", n, { n = it })
                    Picker("תפקיד", L.ROLES.toList(), r) { r = it }
                    Picker("תחום", listOf<Pair<String?, String>>(null to "ללא") + doms.map { it.id to st.dn(it.id) }, d) { d = it }
                    Muted("איפוס סיסמה למשתמש אחר אינו אפשרי מהאפליקציה. המשתמש מחליף סיסמה בעצמו במסך ההגדרות.", 12)
                }
            },
            confirmButton = {
                TextButton({
                    edit = null
                    scope.act(ctx, st, "המשתמש עודכן") { Repo.updateUser(u, mapOf("name" to n.trim(), "role" to r, "domainIds" to listOfNotNull(d))) }
                }) { Text("שמירה") }
            },
            dismissButton = { TextButton({ edit = null }) { Text("ביטול") } },
        )
    }
}

@Composable
fun DomainsAdmin(st: St) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var parent by remember { mutableStateOf<String?>(null) }
    var rename by remember { mutableStateOf<Domain?>(null) }
    val all = st.doms.sortedBy { st.dn(it.id) }
    Card {
        H2("תחום חדש")
        Field("שם התחום", name, { name = it })
        Picker("מתחת לתחום", listOf<Pair<String?, String>>(null to "ללא (תחום ראשי)") + all.filter { it.level < 4 && !it.hidden }.map { it.id to st.dn(it.id) }, parent) { parent = it }
        GoldButton("הוספה", Modifier.fillMaxWidth()) {
            if (name.isBlank()) toast(ctx, "חסר שם")
            else scope.act(ctx, st, "התחום נוסף") { Repo.createDomain(name, st.dom(parent)); name = "" }
        }
    }
    all.forEach { d ->
        Card(Modifier.padding(start = ((d.level - 1) * 18).dp), accent = if (d.hidden) C.mut else C.gold) {
            Text(d.name + if (d.hidden) " (מוסתר)" else "", color = C.ink, fontWeight = FontWeight.Medium)
            Muted("רמה ${d.level}")
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                DarkButton("שינוי שם") { rename = d }
                DarkButton(if (d.hidden) "הצגה" else "הסתרה") {
                    scope.act(ctx, st, null) { Repo.updateDomain(d, mapOf("hidden" to !d.hidden)) }
                }
            }
        }
    }
    rename?.let { d ->
        var n by remember(d.id) { mutableStateOf(d.name) }
        AlertDialog(
            onDismissRequest = { rename = null }, containerColor = C.card,
            title = { Text("שינוי שם", color = C.gl) },
            text = { Field("שם", n, { n = it }) },
            confirmButton = { TextButton({ rename = null; if (n.isNotBlank()) scope.act(ctx, st, "השם עודכן") { Repo.updateDomain(d, mapOf("name" to n.trim())) } }) { Text("שמירה") } },
            dismissButton = { TextButton({ rename = null }) { Text("ביטול") } },
        )
    }
}

@Composable
fun AuditView(st: St) {
    var rows by remember { mutableStateOf<List<AuditRow>?>(null) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { try { rows = Repo.auditLog() } catch (e: Exception) { err = heb(e) } }
    Muted("יומן שלא ניתן לשינוי או למחיקה. 300 הרשומות האחרונות.")
    if (err.isNotEmpty()) Text(err, color = C.er)
    if (rows == null && err.isEmpty()) Muted("טוען...")
    rows?.forEach { r ->
        Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            Text(actionName(r.action) + " · " + st.un(r.uid).ifBlank { r.uid.take(6) }, color = C.ink, fontSize = 14.sp)
            Muted(fmtTime(r.ts) + " · " + r.entity + " " + r.entityId.take(6) + (r.after.takeIf { it.isNotBlank() }?.let { " · " + it.take(120) } ?: ""), 12)
            HorizontalDivider(color = C.line, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

// ---------------------------------------------------------------- settings

@Composable
fun SettingsScreen(st: St, back: () -> Unit, loggedOut: () -> Unit) {
    val me = st.me!!
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var old by remember { mutableStateOf("") }
    var nw by remember { mutableStateOf("") }
    var nw2 by remember { mutableStateOf("") }
    val ver = runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName }.getOrNull() ?: ""
    Page {
        Row(verticalAlignment = Alignment.CenterVertically) {
            H1("הגדרות")
            Box(Modifier.weight(1f))
            DarkButton("חזרה") { back() }
        }
        val upload = rememberPhotoUpload(320, 150_000) { _, data -> scope.act(ctx, st, "התמונה עודכנה") { Repo.setPhoto(me, data) } }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(me, 64); Box(Modifier.padding(6.dp))
                Column {
                    DarkButton(if (me.photo == null) "הוספת תמונה" else "החלפת תמונה") { upload() }
                    if (me.photo != null) DarkButton("הסרת תמונה", color = C.er) { scope.act(ctx, st, "התמונה הוסרה") { Repo.setPhoto(me, null) } }
                }
            }
            Line("שם", me.name); Line("משתמש", me.username); Line("תפקיד", L.ROLES[me.role] ?: "")
            Line("תחומים", me.domainIds.joinToString(", ") { st.dn(it) })
        }
        Card {
            H2("החלפת סיסמה")
            PasswordField("סיסמה נוכחית", old) { old = it }
            PasswordField("סיסמה חדשה (10 תווים לפחות)", nw) { nw = it }
            PasswordField("אימות סיסמה חדשה", nw2) { nw2 = it }
            GoldButton("החלפה", Modifier.fillMaxWidth()) {
                when {
                    nw.length < 10 -> toast(ctx, "הסיסמה קצרה מ־10 תווים")
                    nw != nw2 -> toast(ctx, "הסיסמאות לא זהות")
                    else -> scope.act(ctx, st, "הסיסמה הוחלפה") { Repo.changeOwnPassword(old, nw); old = ""; nw = ""; nw2 = "" }
                }
            }
        }
        Card {
            H2("התראות")
            Muted("האפליקציה בודקת בערך כל רבע שעה: משימה חדשה, משימה שהוחזרה, ובבוקר של תאריך משימה מתוכננת (מ־07:00). " +
                "למנהלים: משימות שממתינות לאישור, בקשות חדשות וחריגות מזמן הטיפול.", 14)
        }
        Gap()
        DarkButton("יציאה מהחשבון", Modifier.fillMaxWidth(), color = C.er) {
            scope.launch { Repo.logout(); st.me = null; loggedOut() }
        }
        Gap(); Muted("גרסה $ver · מערכת בלמ״ס בלבד", 12)
    }
}
