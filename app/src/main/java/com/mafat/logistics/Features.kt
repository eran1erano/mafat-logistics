@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class, androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.mafat.logistics

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter

// ---------------------------------------------------------------- permissions (client side; the rules decide)

/** Who may manage a task here: a staff task only its giver or the super-admin; other tasks any manager who sees them. */
fun canManage(me: User, t: Task) = if (t.staffTask) me.isSuper || t.creatorId == me.id else me.isStaff

// ---------------------------------------------------------------- photos

/**
 * Photo upload with the mandatory declaration: before the picker opens, the user must
 * confirm that the photo is unclassified. Returns a function that starts the flow.
 */
@Composable
fun rememberPhotoUpload(maxDim: Int, maxBytes: Int, onReady: (name: String, dataUrl: String) -> Unit): () -> Unit {
    val ctx = LocalContext.current
    var ask by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) appScope.launch {
            try {
                val data = withContext(Dispatchers.IO) { Img.compress(ctx, uri, maxDim, maxBytes) }
                onReady("תמונה_" + DateTimeFormatter.ofPattern("yyyyMMdd_HHmm").format(java.time.LocalDateTime.now(L.ZONE)) + ".jpg", data)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                toast(ctx.applicationContext, heb(e))
            }
        }
    }
    if (ask) ClassifiedDialog({ ask = false }) { ask = false; pick.launch("image/*") }
    return { ask = true }
}

/** "I declare the material is unclassified" — shown automatically before every upload. */
@Composable
fun ClassifiedDialog(close: () -> Unit, ok: () -> Unit) {
    var yes by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text("הצהרה לפני העלאה", color = C.wa, fontWeight = FontWeight.Bold) },
        text = {
            Column {
                Text("המערכת מאושרת לחומר בלתי מסווג (בלמ״ס) בלבד.", color = C.ink)
                Gap(6)
                Muted("אין להעלות מסמכים, צילומי מסך או תמונות שמכילים מידע מסווג, מיקומים רגישים או פרטים אישיים שאינם נדרשים.", 13)
                Gap(8)
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { yes = !yes }) {
                    Checkbox(yes, { yes = it }, colors = CheckboxDefaults.colors(checkedColor = C.gold))
                    Text("אני מצהיר שהחומר שאני מעלה הוא בלתי מסווג", color = C.ink, fontWeight = FontWeight.Medium)
                }
            }
        },
        confirmButton = { TextButton({ if (yes) ok() }, enabled = yes) { Text("המשך לבחירת תמונה") } },
        dismissButton = { TextButton(close) { Text("ביטול") } },
    )
}

/** Round profile picture, or the initials when there is none. */
@Composable
fun Avatar(u: User?, size: Int = 40) {
    val img = remember(u?.photo) { Img.decode(u?.photo) }
    Box(
        Modifier.size(size.dp).clip(CircleShape).background(C.line),
        contentAlignment = Alignment.Center,
    ) {
        if (img != null) Image(img, u?.name, Modifier.size(size.dp), contentScale = ContentScale.Crop)
        else Text(
            (u?.name ?: "?").split(" ").filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1) },
            color = C.gl, fontSize = (size / 2.6).sp, fontWeight = FontWeight.Bold,
        )
    }
}

/** Photos attached to a task: list (tap to enlarge) and upload. */
@Composable
fun TaskFiles(st: St, t: Task) {
    val ctx = LocalContext.current
    var files by remember(t.id) { mutableStateOf<List<TaskFile>?>(null) }
    var big by remember { mutableStateOf<TaskFile?>(null) }
    var reload by remember { mutableStateOf(0) }
    LaunchedEffect(t.id, reload) { files = runCatching { Repo.files(t) }.getOrElse { emptyList() } }
    val upload = rememberPhotoUpload(1600, 850_000) { name, data ->
        appScope.launch {
            try { Repo.addFile(t, name, data); toast(ctx.applicationContext, "התמונה צורפה"); reload++ }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { toast(ctx.applicationContext, heb(e)) }
        }
    }
    Gap(10); H2("תמונות")
    val l = files
    when {
        l == null -> Muted("טוען...")
        l.isEmpty() -> Muted("אין תמונות.")
        else -> FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            l.forEach { f ->
                val img = remember(f.id) { Img.decode(f.data) }
                if (img != null) Image(
                    img, f.name,
                    Modifier.size(74.dp).clip(RoundedCornerShape(10.dp)).clickable { big = f },
                    contentScale = ContentScale.Crop,
                )
            }
        }
    }
    Gap(6)
    DarkButton("+ צירוף תמונה") { upload() }
    big?.let { f ->
        val img = remember(f.id) { Img.decode(f.data) }
        AlertDialog(
            onDismissRequest = { big = null }, containerColor = C.card,
            title = { Text(f.name, color = C.gl, fontSize = 14.sp) },
            text = {
                Column {
                    if (img != null) Image(img, f.name, Modifier.fillMaxWidth(), contentScale = ContentScale.FillWidth)
                    Muted(st.un(f.by) + " · " + fmtTime(f.created) + " · הוצהר כבלמ״ס", 12)
                }
            },
            confirmButton = { TextButton({ big = null }) { Text("סגירה") } },
        )
    }
}

// ---------------------------------------------------------------- vehicles and fuel

@Composable
fun VehicleInfo(v: Vehicle?) {
    if (v == null) return
    Column(
        Modifier.fillMaxWidth().padding(vertical = 6.dp).clip(RoundedCornerShape(12.dp)).background(Color(0xFF1B1A14)).padding(10.dp),
    ) {
        Text("פרטי הרכב", color = C.gold, fontWeight = FontWeight.Medium)
        Line("סוג רכב", v.name)
        Line("מספר רכב", v.plate)
        Line("קוד רכב", v.code)
        Line("קוד דלק", v.fuelCode)
    }
}

/** Vehicle picker, shown for tasks in a vehicle domain. */
@Composable
fun VehiclePicker(st: St, domId: String?, value: String?, onChange: (String?) -> Unit) {
    if (!st.isVehicleDom(domId)) return
    val list = st.vehicles.filter { it.active || it.id == value }
    if (list.isEmpty()) { Muted("אין רכבים ברשימה. מנהל-על מוסיף רכבים בלשונית ניהול › רכבים.", 13); return }
    Picker("רכב (חובה במשימת רכב)", listOf<Pair<String?, String>>(null to "בחירת רכב") + list.map { it.id to it.label }, value) { onChange(it) }
    VehicleInfo(st.veh(value))
}

/** End-of-drive fuel report. "Missing fuel" opens a refuel task for tomorrow automatically. */
@Composable
fun FuelDialog(v: Vehicle?, close: () -> Unit, ok: (String, Long?) -> Unit) {
    var f by remember { mutableStateOf<String?>(null) }
    var km by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text("סיום נסיעה – דיווח דלק", color = C.gl) },
        text = {
            Column {
                v?.let { Muted(it.label, 13) }
                Text("האם יש מעל חצי מיכל דלק?", color = C.ink, fontWeight = FontWeight.Medium)
                Gap(4)
                listOf(
                    "ok" to "כן, יש מעל חצי מיכל",
                    "refueled" to "לא היה – תדלקתי",
                    "low" to "חסר דלק ולא הצלחתי לתדלק",
                ).forEach { (k, label) ->
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().clickable { f = k }) {
                        RadioButton(f == k, { f = k }, colors = RadioButtonDefaults.colors(selectedColor = C.gold))
                        Text(label, color = if (k == "low") C.wa else C.ink)
                    }
                }
                if (f == "low") Muted("תיפתח אוטומטית משימת השלמת דלק למחר על אותו רכב. המנהל יכול להעביר אותה למבצע אחר.", 12)
                Gap(6)
                Field("קילומטראז' בסיום הנסיעה (לא חובה)", km, { km = it.filter { c -> c.isDigit() }.take(7) })
            }
        },
        confirmButton = { TextButton({ f?.let { ok(it, km.toLongOrNull()) } }, enabled = f != null) { Text("אישור וסיום") } },
        dismissButton = { TextButton(close) { Text("ביטול") } },
    )
}

// ---------------------------------------------------------------- postpone

/** Move an unfinished task to tomorrow or another day, with a reason. Same task, no new one. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PostponeDialog(t: Task, close: () -> Unit, ok: (LocalDate, String) -> Unit) {
    val today = L.today()
    var day by remember { mutableStateOf(today.plusDays(1)) }
    var reason by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text("העברה ליום אחר", color = C.gl) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(t.title, color = C.ink, fontWeight = FontWeight.Medium)
                Muted("המשימה נשארת אותה משימה, עם ההיסטוריה שלה. זמן הטיפול מתחיל מחדש ביום החדש" + if (t.deadline != null) ", והדד ליין זז באותו מספר ימים." else ".", 12)
                DateField("ליום", if (day.isAfter(today)) day else null) { day = it ?: today }
                Field("סיבה מוצדקת (חובה)", reason, { reason = it }, lines = 2)
            }
        },
        confirmButton = { TextButton({ if (reason.isNotBlank()) ok(day, reason.trim()) }, enabled = reason.isNotBlank()) { Text("העברה") } },
        dismissButton = { TextButton(close) { Text("ביטול") } },
    )
}

// ---------------------------------------------------------------- staff tasks

@Composable
fun StaffTasksScreen(st: St) {
    val me = st.me!!
    var f by remember { mutableStateOf("toMe") }
    var adding by remember { mutableStateOf(false) }
    val all = st.tasks.filter { it.staffTask }
    val toMe = all.filter { it.assigneeId == me.id && it.open }
    val fromMe = all.filter { it.creatorId == me.id && it.open }
    val open = all.filter { it.open }
    Page {
        H1("ניהול משימות סגל")
        Muted("משימות בין אנשי הסגל: מנהל נותן משימה למנהל אחר, גם מתחום אחר. חיילים לא רואים את המשימות האלה.", 13)
        Gap(6)
        if (adding) NewTaskForm(st, staff = true) { adding = false }
        else GoldButton("+ משימת סגל חדשה", Modifier.fillMaxWidth()) { adding = true }
        Chips {
            Chip("אליי · ${toMe.size}", f == "toMe") { f = "toMe" }
            Chip("נתתי · ${fromMe.size}", f == "fromMe") { f = "fromMe" }
            Chip("פתוחות · ${open.size}", f == "open") { f = "open" }
            Chip("הכל · ${all.size}", f == "all") { f = "all" }
        }
        val l = when (f) { "toMe" -> toMe; "fromMe" -> fromMe; "open" -> open; else -> all }
        if (l.isEmpty()) Muted("אין משימות סגל להצגה.")
        l.forEach { TaskCard(st, it) }
    }
}

// ---------------------------------------------------------------- people ("soldiers" tab)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SoldiersScreen(st: St) {
    var f by remember { mutableStateOf("all") }
    var role by remember { mutableStateOf("all") }
    var show by remember { mutableStateOf<User?>(null) }
    data class P(val u: User, val done: Int, val total: Int, val planned: Int)
    val ps = st.people.filter { it.active }.map { u ->
        val ts = st.tasks.filter { it.assigneeId == u.id && it.status !in setOf("cancelled", "rejected") }
        val now = ts.filter { !it.scheduled }
        P(u, now.count { it.status == "done" }, now.size, ts.count { it.scheduled })
    }.filter { role == "all" || it.u.role == role }
    // green: nothing pending (no tasks, or all done) · amber: some done · red: none done yet
    fun state(p: P) = when { p.done >= p.total -> "g"; p.done == 0 -> "r"; else -> "a" }
    val shown = ps.filter { f == "all" || state(it) == f }.sortedWith(compareBy({ state(it) != "r" }, { state(it) != "a" }, { it.u.name }))
    Page {
        H1("מצב החיילים והסגל")
        Muted("לכל אחד: משימות / בוצעו. ירוק: אין משימות פתוחות · צהוב: בתהליך · אדום: עוד לא ביצע. משימות מתוכננות נספרות מהתאריך שלהן.", 13)
        Chips {
            Chip("כולם · ${ps.size}", f == "all") { f = "all" }
            Chip("ירוק · ${ps.count { state(it) == "g" }}", f == "g") { f = "g" }
            Chip("בתהליך · ${ps.count { state(it) == "a" }}", f == "a") { f = "a" }
            Chip("לא ביצע · ${ps.count { state(it) == "r" }}", f == "r") { f = "r" }
        }
        Chips {
            Chip("כל התפקידים", role == "all") { role = "all" }
            L.ROLES.forEach { (k, v) -> Chip(v, role == k) { role = k } }
        }
        if (shown.isEmpty()) Muted("אין אנשים להצגה.")
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            shown.forEach { p ->
                val g = when (state(p)) {
                    "g" -> listOf(Color(0xFF5E9C80), Color(0xFF2E5E49))
                    "a" -> listOf(Color(0xFFD6B04E), Color(0xFF7E6120))
                    else -> listOf(Color(0xFFC0645A), Color(0xFF6E2B25))
                }
                Column(
                    Modifier.padding(5.dp).width(104.dp).clickable { show = p.u },
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        Modifier.size(96.dp).background(Brush.linearGradient(g), CircleShape).padding(4.dp)
                            .background(Color(0xFF111112), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            if (p.u.photo != null) Avatar(p.u, 34)
                            Text("${p.total}/${p.done}", color = g[0], fontWeight = FontWeight.Bold, fontSize = 20.sp)
                            Text("משימות/בוצעו", color = C.mut, fontSize = 9.sp)
                        }
                    }
                    Text(p.u.name, color = C.ink, fontSize = 13.sp, textAlign = TextAlign.Center, fontWeight = FontWeight.Medium, maxLines = 2)
                    if (p.u.isStaff) Text(L.ROLES[p.u.role] ?: "", color = C.gold, fontSize = 10.sp)
                    if (p.planned > 0) Text("+${p.planned} מתוכננות", color = C.blue, fontSize = 10.sp)
                }
            }
        }
    }
    show?.let { u ->
        AlertDialog(
            onDismissRequest = { show = null }, containerColor = C.card,
            title = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Avatar(u, 44); Box(Modifier.width(10.dp))
                    Column { Text(u.name, color = C.gl); Muted(L.ROLES[u.role] ?: "", 12) }
                }
            },
            text = {
                Column(Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState())) {
                    val l = st.tasks.filter { it.assigneeId == u.id }
                    if (l.isEmpty()) Muted("אין משימות.")
                    l.forEach { t ->
                        Card(accent = if (t.open) (if (t.sla() == "breach") C.er else C.gold) else statusColor(t.status)) {
                            Text(t.title, color = C.ink, fontWeight = FontWeight.Medium)
                            TaskTags(st, t)
                        }
                    }
                }
            },
            confirmButton = { TextButton({ show = null }) { Text("סגירה") } },
        )
    }
}

// ---------------------------------------------------------------- reports: filter, analysis, Excel

fun taskKind(t: Task) = when {
    t.staffTask -> "משימת סגל"
    t.fuelFor != null -> "השלמת דלק (אוטומטית)"
    t.vehicleId != null -> "משימת רכב"
    else -> "משימה"
}

fun taskRows(st: St, list: List<Task>): List<List<String>> {
    val head = listOf(
        "מזהה", "כותרת", "תיאור", "סוג משימה", "תחום ראשי", "תחום מלא", "דחיפות", "סטטוס", "מבצע", "תפקיד המבצע",
        "נוצרה על ידי", "נוצרה", "תאריך ביצוע", "שעת התחלה", "דד ליין", "עודכנה", "זמן טיפול", "רכב", "מספר רכב",
        "קוד רכב", "דיווח דלק", "נדרש אישור מנהל", "נימוק אחרון", "מקור (בקשת קליטה)",
        "שלבים (בוצעו/סה\"כ)", "ציוד חד פעמי", "ציוד מושאל", "מושאל שטרם הוחזר", "שואל", "יחידת השואל", "טלפון השואל", "להחזיר עד", "נחתם", "משימה חוזרת",
    )
    return listOf(head) + list.map { t ->
        val v = st.veh(t.vehicleId)
        val who = st.users.find { it.id == t.assigneeId } ?: st.me?.takeIf { it.id == t.assigneeId }
        listOf(
            t.id, t.title, t.description, taskKind(t), st.rootName(t.domainId), st.dn(t.domainId),
            L.URGENCY[t.urgency] ?: t.urgency, L.STATUS[t.status] ?: t.status, st.un(t.assigneeId), who?.let { L.ROLES[it.role] } ?: "",
            st.un(t.creatorId), fmtFull(t.created), t.startDate?.format(L.DAY) ?: "מיידי", t.startTime?.format(L.HM) ?: "",
            t.deadline?.let { it.toLocalDate().format(L.DAY) + " " + it.toLocalTime().format(L.HM) } ?: "", fmtFull(t.updated),
            if (t.scheduled) "מתוכננת" else when (t.sla()) { "breach" -> "חריגה"; "warn80", "warn50" -> "מתקרבת"; else -> "תקין" } + " ${t.slaPct()}%",
            v?.name ?: "", v?.plate ?: "", v?.code ?: "", FUEL[t.fuel] ?: "", if (t.requiresApproval) "כן" else "לא", t.note,
            if (t.intakeId != null) "כן" else "",
            if (t.checklist.isEmpty()) "" else "${t.checklist.count { it.done }}/${t.checklist.size}",
            t.items.filter { it.kind != "loan" }.joinToString(", ") { "${it.qty} ${it.name}" },
            t.items.filter { it.kind == "loan" }.joinToString(", ") { "${it.qty} ${it.name}" },
            t.outstanding.joinToString(", ") { "${it.qty} ${it.name}" },
            t.loan?.name ?: "", t.loan?.unit ?: "", t.loan?.phone ?: "", t.loan?.due?.format(L.DAY) ?: "",
            if (t.loan?.sig != null) "כן" else if (t.loan != null) "לא" else "", if (t.recurringId != null) "כן" else "",
        )
    }
}

fun fmtFull(ms: Long): String =
    if (ms == 0L) "" else DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm").format(Instant.ofEpochMilli(ms).atZone(L.ZONE))

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ReportsScreen(st: St) {
    val me = st.me!!
    val ctx = LocalContext.current
    var who by remember { mutableStateOf<String?>(null) }
    var role by remember { mutableStateOf<String?>(null) }
    var root by remember { mutableStateOf<String?>(null) }
    var stat by remember { mutableStateOf("all") }
    var period by remember { mutableStateOf("all") }
    var pending by remember { mutableStateOf<(suspend () -> List<Pair<String, List<List<String>>>>)?>(null) }
    val save = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ) { uri ->
        val job = pending; pending = null
        if (uri != null && job != null) appScope.launch {
            try {
                val sheets = job()
                withContext(Dispatchers.IO) {
                    ctx.contentResolver.openOutputStream(uri)?.use { it.write(Xlsx.build(sheets)) } ?: throw AppError("לא ניתן לשמור את הקובץ")
                }
                toast(ctx.applicationContext, "הקובץ נשמר")
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { toast(ctx.applicationContext, heb(e)) }
        }
    }
    val roots = st.doms.filter { it.parentId == null }
    val since = when (period) {
        "7" -> System.currentTimeMillis() - 7L * 86_400_000
        "30" -> System.currentTimeMillis() - 30L * 86_400_000
        "year" -> LocalDate.of(L.today().year, 1, 1).atStartOfDay(L.ZONE).toInstant().toEpochMilli()
        else -> 0L
    }
    fun roleOf(id: String?) = (st.users.find { it.id == id } ?: me.takeIf { it.id == id })?.role
    val list = st.tasks.filter { t ->
        (who == null || t.assigneeId == who || t.creatorId == who) &&
            (role == null || roleOf(t.assigneeId) == role) &&
            (root == null || st.dom(t.domainId)?.path?.firstOrNull() == root) &&
            t.created >= since &&
            when (stat) { "open" -> t.open; "done" -> t.status == "done"; "late" -> t.open && t.sla() == "breach"; "other" -> t.status in setOf("rejected", "cancelled"); else -> true }
    }
    val stamp = DateTimeFormatter.ofPattern("yyyy-MM-dd_HHmm").format(java.time.LocalDateTime.now(L.ZONE))
    Page {
        H1("דוחות וניתוח")
        WeeklySummary(st)
        if (me.isManager) Muted("מוצגות המשימות של התחומים שלך ומשימות הסגל שלך.", 13)
        Card {
            H2("סינון")
            Picker("אדם (מבצע או יוצר)", listOf<Pair<String?, String>>(null to "כולם") + st.users.sortedBy { it.name }.map { it.id to (it.name + " · " + (L.ROLES[it.role] ?: "") + if (it.deleted) " (נמחק)" else "") }, who) { who = it }
            Picker("תפקיד המבצע", listOf<Pair<String?, String>>(null to "כל התפקידים") + L.ROLES.toList(), role) { role = it }
            Picker("תחום", listOf<Pair<String?, String>>(null to "כל התחומים") + roots.map { it.id to it.name }, root) { root = it }
            Picker("סטטוס", listOf("all" to "הכל", "open" to "פתוחות", "late" to "בחריגה / באיחור", "done" to "הושלמו", "other" to "נדחו / בוטלו"), stat) { stat = it }
            Picker("תקופה (לפי יצירה)", listOf("all" to "הכל", "7" to "7 ימים אחרונים", "30" to "30 ימים אחרונים", "year" to "מתחילת השנה"), period) { period = it }
            Gap(4)
            Text("${list.size} משימות בסינון", color = C.gl, fontWeight = FontWeight.Medium)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            GoldButton("ייצוא הסינון לאקסל", Modifier.weight(1f)) {
                val l = list
                pending = { listOf("משימות" to taskRows(st, l)) }
                save.launch("משימות_$stamp.xlsx")
            }
            DarkButton("ייצוא כל המידע", Modifier.weight(1f)) {
                pending = { fullExport(st) }
                save.launch("לוגיסטיקה_כל_המידע_$stamp.xlsx")
            }
        }
        Gap()
        Card {
            H2("לפי תחום")
            Bars(list.groupingBy { st.rootName(it.domainId) }.eachCount().toList().sortedByDescending { it.second }, list.size, C.gold)
        }
        Card {
            H2("לפי סוג משימה")
            Bars(list.groupingBy { taskKind(it) }.eachCount().toList().sortedByDescending { it.second }, list.size, C.blue)
        }
        Card {
            H2("לפי סטטוס")
            Bars(list.groupingBy { if (it.scheduled) "מתוכננת" else L.STATUS[it.status] ?: it.status }.eachCount().toList().sortedByDescending { it.second }, list.size, C.ok)
        }
        Card {
            H2("לפי מבצע (10 המובילים)")
            Bars(list.groupingBy { st.un(it.assigneeId).ifBlank { "ללא מבצע" } }.eachCount().toList().sortedByDescending { it.second }.take(10), list.size, C.wa)
        }
        val late = list.count { it.open && it.sla() == "breach" }
        val done = list.count { it.status == "done" }
        Card {
            H2("תמונת מצב")
            Line("הושלמו", "$done מתוך ${list.size}" + if (list.isNotEmpty()) " (${done * 100 / list.size}%)" else "")
            Line("פתוחות בחריגה / באיחור", "$late")
            Line("הועברו ליום אחר", "${list.count { it.note.isNotBlank() && it.open }} (פתוחות עם נימוק)")
            Line("דיווחי חוסר דלק", "${list.count { it.fuel == "low" }}")
        }
    }
}

/** Horizontal bar chart: label, bar, count and share. */
@Composable
fun Bars(data: List<Pair<String, Int>>, total: Int, color: Color) {
    if (data.isEmpty()) { Muted("אין נתונים."); return }
    val max = data.maxOf { it.second }.coerceAtLeast(1)
    data.forEach { (k, n) ->
        Column(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
            Row(Modifier.fillMaxWidth()) {
                Text(k, color = C.ink, fontSize = 13.sp, modifier = Modifier.weight(1f))
                Text("$n" + if (total > 0) " · ${n * 100 / total}%" else "", color = C.mut, fontSize = 12.sp)
            }
            Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp)).background(C.line)) {
                Box(Modifier.fillMaxWidth(n.toFloat() / max).height(10.dp).clip(RoundedCornerShape(5.dp)).background(color))
            }
        }
    }
}

/** Everything the signed-in manager can see, one sheet per kind. The activity log only for the super-admin. */
suspend fun fullExport(st: St): List<Pair<String, List<List<String>>>> {
    val out = mutableListOf("משימות" to taskRows(st, st.tasks))
    out += "משתמשים" to (listOf(listOf("שם", "שם משתמש", "תפקיד", "תחומים", "מצב")) + st.users.map { u ->
        listOf(u.name, u.username, L.ROLES[u.role] ?: u.role, u.domainIds.joinToString(", ") { st.dn(it) },
            when { u.deleted -> "נמחק"; u.active -> "פעיל"; else -> "מושבת" })
    })
    out += "רכבים" to (listOf(listOf("סוג רכב", "מספר רכב", "קוד רכב", "קוד דלק", "פעיל")) + st.vehicles.map { v ->
        listOf(v.name, v.plate, v.code, v.fuelCode, if (v.active) "כן" else "לא")
    })
    out += "בקשות קליטה" to (listOf(listOf("כותרת", "פירוט", "מקור", "תחום", "סטטוס", "נפתחה על ידי", "נפתחה", "נימוק החלטה")) + st.intake.map { i ->
        listOf(i.title, i.details, i.source, st.dn(i.domainId), mapOf("new" to "חדשה", "approved" to "אושרה", "rejected" to "נדחתה")[i.status] ?: i.status,
            st.un(i.createdBy), fmtFull(i.created), i.decisionNote)
    })
    out += "ציוד מושאל" to (listOf(listOf("משימה", "פריט", "כמות", "שואל", "יחידה", "טלפון", "להחזיר עד", "הוחזר", "הוחזר בתאריך", "סומן על ידי", "נחתם")) +
        st.tasks.flatMap { t -> t.items.filter { it.kind == "loan" }.map { i ->
            listOf(t.title, i.name, "${i.qty}", t.loan?.name ?: "", t.loan?.unit ?: "", t.loan?.phone ?: "", t.loan?.due?.format(L.DAY) ?: "",
                if (i.returned) "כן" else "לא", fmtStamp(i.returnedAt), st.un(i.returnedBy), if (t.loan?.sig != null) "כן" else "לא")
        } })
    out += "יומן רכבים" to (listOf(listOf("רכב", "מספר רכב", "זמן", "סוג", "קילומטראז'", "הערה", "נרשם על ידי")) +
        st.vehicles.flatMap { v -> runCatching { Repo.vehicleLog(v) }.getOrDefault(emptyList()).map { e ->
            listOf(v.name, v.plate, fmtFull(e.created), LOGTYPE[e.type] ?: e.type, e.km?.toString() ?: "", e.note, st.un(e.by))
        } })
    out += "תחומים" to (listOf(listOf("תחום", "נתיב מלא", "מוסתר")) + st.doms.map { d -> listOf(d.name, st.dn(d.id), if (d.hidden) "כן" else "לא") })
    if (st.me?.isSuper == true) {
        val rows = runCatching { Repo.auditLog() }.getOrDefault(emptyList())
        out += "יומן פעילות" to (listOf(listOf("זמן", "משתמש", "פעולה", "סוג", "מזהה", "לפני", "אחרי")) + rows.map { r ->
            listOf(fmtFull(r.ts), st.un(r.uid), actionName(r.action), r.entity, r.entityId, r.before, r.after)
        })
    }
    return out
}

// ---------------------------------------------------------------- vehicles admin (super-admin)

@Composable
fun VehiclesAdmin(st: St) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var edit by remember { mutableStateOf<Vehicle?>(null) }
    var name by remember { mutableStateOf("") }
    var plate by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var fuel by remember { mutableStateOf("") }
    var test by remember { mutableStateOf<LocalDate?>(null) }
    var ins by remember { mutableStateOf<LocalDate?>(null) }
    var svc by remember { mutableStateOf("") }
    var logFor by remember { mutableStateOf<Vehicle?>(null) }
    fun clear() { edit = null; name = ""; plate = ""; code = ""; fuel = ""; test = null; ins = null; svc = "" }
    Muted("משימה בתחום שיש בשמו \"רכב\" (למשל רכב ותחבורה, וכל תת־תחום שלו) מחייבת בחירת רכב. הנהג רואה את פרטי הרכב במשימה.", 13)
    Card {
        H2(if (edit == null) "רכב חדש" else "עריכת רכב")
        Field("סוג רכב (למשל: טויוטה היילקס)", name, { name = it })
        Field("מספר רכב", plate, { plate = it })
        Field("קוד רכב", code, { code = it })
        Field("קוד דלק", fuel, { fuel = it })
        ExpiryField("טסט בתוקף עד", test) { test = it }
        ExpiryField("ביטוח בתוקף עד", ins) { ins = it }
        Field("טיפול הבא בקילומטראז' (לא חובה)", svc, { svc = it.filter { c -> c.isDigit() }.take(7) })
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            GoldButton(if (edit == null) "הוספה" else "שמירה", Modifier.weight(1f)) {
                if (name.isBlank() || plate.isBlank()) toast(ctx, "חסרים סוג רכב או מספר רכב")
                else { val v = edit; val t0 = test; val i0 = ins; val s0 = svc.toLongOrNull()
                    scope.act(ctx, st, if (v == null) "הרכב נוסף" else "הרכב עודכן") { Repo.saveVehicle(v, name, plate, code, fuel, v?.active ?: true, t0, i0, s0) }; clear() }
            }
            if (edit != null) DarkButton("ביטול") { clear() }
        }
    }
    if (st.vehicles.isEmpty()) Muted("אין רכבים.")
    st.vehicles.forEach { v ->
        Card(accent = if (v.active) C.gold else C.mut) {
            Text(v.name + if (v.active) "" else " (לא פעיל)", color = C.ink, fontWeight = FontWeight.Medium)
            Muted("מספר: ${v.plate} · קוד רכב: ${v.code} · קוד דלק: ${v.fuelCode}")
            Muted(listOfNotNull(v.testExpiry?.let { "טסט עד " + it.format(L.DAY) }, v.insuranceExpiry?.let { "ביטוח עד " + it.format(L.DAY) },
                st.km[v.id]?.let { "$it ק\"מ" }, v.serviceKm?.let { "טיפול ב־$it" }).joinToString(" · "), 12)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                DarkButton("עריכה") { edit = v; name = v.name; plate = v.plate; code = v.code; fuel = v.fuelCode; test = v.testExpiry; ins = v.insuranceExpiry; svc = v.serviceKm?.toString() ?: "" }
                DarkButton("יומן") { logFor = v }
                DarkButton(if (v.active) "הוצאה משימוש" else "החזרה לשימוש", color = if (v.active) C.er else C.ok) {
                    scope.act(ctx, st, null) { Repo.saveVehicle(v, v.name, v.plate, v.code, v.fuelCode, !v.active) }
                }
            }
        }
    }
    logFor?.let { VehicleLogDialog(st, it) { logFor = null } }
}

/** A date that may be in the past too (document expiry). */
@Composable
fun ExpiryField(label: String, value: LocalDate?, onChange: (LocalDate?) -> Unit) {
    var pick by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Column(Modifier.weight(1f)) { Muted(label); Text(value?.format(L.DAY) ?: "לא הוזן", color = C.ink) }
        DarkButton("בחירה") { pick = true }
        if (value != null) TextButton({ onChange(null) }) { Text("ניקוי", color = C.mut) }
    }
    if (pick) {
        val ps = androidx.compose.material3.rememberDatePickerState(
            initialSelectedDateMillis = (value ?: L.today()).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli(),
        )
        androidx.compose.material3.DatePickerDialog(
            onDismissRequest = { pick = false },
            confirmButton = {
                TextButton({
                    ps.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(java.time.ZoneOffset.UTC).toLocalDate()) }
                    pick = false
                }) { Text("אישור") }
            },
            dismissButton = { TextButton({ pick = false }) { Text("ביטול") } },
        ) { androidx.compose.material3.DatePicker(ps) }
    }
}
