@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class, androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.mafat.logistics

import android.graphics.Bitmap
import android.graphics.Paint
import android.util.Base64
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

val ITEMKIND = linkedMapOf("loan" to "מושאל – חוזר ללוגיסטיקה", "consumable" to "חד פעמי – ללא החזרה")
fun nowStr(): String = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm").format(LocalDateTime.now(L.ZONE))
fun fmtStamp(s: String?): String = s?.let { runCatching { LocalDateTime.parse(it).format(DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm")) }.getOrNull() } ?: ""

// ---------------------------------------------------------------- signature

/** Finger signature on the screen, saved as a small PNG. */
@Composable
fun SignatureDialog(who: String, close: () -> Unit, ok: (String) -> Unit) {
    val strokes = remember { mutableStateListOf<List<Offset>>() }
    var cur by remember { mutableStateOf<List<Offset>>(emptyList()) }
    var size by remember { mutableStateOf(IntSize(1, 1)) }
    fun export(): String {
        val w = 360; val h = 150
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        c.drawColor(android.graphics.Color.WHITE)
        val p = Paint().apply { color = android.graphics.Color.BLACK; strokeWidth = 3f; style = Paint.Style.STROKE; isAntiAlias = true; strokeCap = Paint.Cap.ROUND }
        val sx = w.toFloat() / size.width; val sy = h.toFloat() / size.height
        (strokes + listOf(cur)).forEach { s -> s.zipWithNext().forEach { (a, b) -> c.drawLine(a.x * sx, a.y * sy, b.x * sx, b.y * sy, p) } }
        val out = ByteArrayOutputStream(); bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text("חתימת השואל", color = C.gl) },
        text = {
            Column {
                Muted("$who מאשר שקיבל את הציוד המושאל ויחזיר אותו ללוגיסטיקה.", 13)
                Gap(6)
                Canvas(
                    Modifier.fillMaxWidth().height(170.dp).clip(RoundedCornerShape(10.dp)).background(Color.White)
                        .onSizeChanged { size = it }
                        .pointerInput(Unit) {
                            detectDragGestures(
                                onDragStart = { cur = listOf(it) },
                                onDrag = { ch, _ -> cur = cur + ch.position },
                                onDragEnd = { strokes.add(cur); cur = emptyList() },
                            )
                        },
                ) {
                    (strokes + listOf(cur)).forEach { s ->
                        if (s.size > 1) {
                            val path = Path().apply { moveTo(s[0].x, s[0].y); s.drop(1).forEach { lineTo(it.x, it.y) } }
                            drawPath(path, Color.Black, style = Stroke(width = 5f))
                        }
                    }
                }
                TextButton({ strokes.clear(); cur = emptyList() }) { Text("ניקוי") }
            }
        },
        confirmButton = { TextButton({ if (strokes.isNotEmpty()) ok(export()) }, enabled = strokes.isNotEmpty()) { Text("שמירת החתימה") } },
        dismissButton = { TextButton(close) { Text("ביטול") } },
    )
}

// ---------------------------------------------------------------- editors used in forms

/** Checklist typed as lines: one step per line. */
fun parseChecklist(s: String) = s.lines().map { it.trim() }.filter { it.isNotEmpty() }.take(40).map { Check(it, false) }

/** Equipment lines editor: name, quantity, loan or consumable. */
@Composable
fun ItemsEditor(items: List<Item>, onChange: (List<Item>) -> Unit) {
    var name by remember { mutableStateOf("") }
    var qty by remember { mutableStateOf("1") }
    var kind by remember { mutableStateOf("loan") }
    Muted("ציוד (לא חובה)")
    items.forEachIndexed { i, it ->
        Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("${it.qty} × ${it.name}", color = C.ink, modifier = Modifier.weight(1f))
            Tag(if (it.kind == "loan") "מושאל" else "חד פעמי", if (it.kind == "loan") C.blue else C.mut)
            TextButton({ onChange(items.filterIndexed { j, _ -> j != i }) }) { Text("הסרה", color = C.er, fontSize = 12.sp) }
        }
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { Field("פריט (למשל: שולחן)", name, { name = it }) }
        Box(Modifier.width(76.dp)) { Field("כמות", qty, { qty = it.filter { c -> c.isDigit() }.take(5) }) }
    }
    Chips { ITEMKIND.forEach { (k, v) -> Chip(v, kind == k) { kind = k } } }
    DarkButton("+ הוספת פריט") {
        if (name.isNotBlank()) { onChange(items + Item(name.trim().take(100), qty.toLongOrNull()?.coerceAtLeast(1) ?: 1, kind)); name = ""; qty = "1" }
    }
}

// ---------------------------------------------------------------- inside a task: checklist, equipment, loan

@Composable
fun WorkSection(st: St, t: Task) {
    val me = st.me ?: return
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val mine = t.assigneeId == me.id
    val manage = canManage(me, t)
    val can = (mine || manage) && t.status !in setOf("rejected", "cancelled")
    var checks by remember(t.id, t.updated) { mutableStateOf(t.checklist) }
    var items by remember(t.id, t.updated) { mutableStateOf(t.items) }
    var loan by remember(t.id, t.updated) { mutableStateOf(t.loan) }
    var editItems by remember { mutableStateOf(false) }
    var editLoan by remember { mutableStateOf(false) }
    var sign by remember { mutableStateOf(false) }
    fun save(what: String, c: List<Check> = checks, i: List<Item> = items, l: Loan? = loan, ok: String? = null) {
        checks = c; items = i; loan = l
        scope.act(ctx, st, ok) { Repo.saveWork(t, c, i, l, what) }
    }
    if (checks.isNotEmpty()) {
        Gap(10); H2("שלבי ביצוע · ${checks.count { it.done }}/${checks.size}")
        checks.forEachIndexed { i, c ->
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().clickable(enabled = can) {
                save("checklist", c = checks.mapIndexed { j, x -> if (j == i) x.copy(done = !x.done) else x })
            }) {
                Checkbox(c.done, { if (can) save("checklist", c = checks.mapIndexed { j, x -> if (j == i) x.copy(done = it) else x }) },
                    enabled = can, colors = CheckboxDefaults.colors(checkedColor = C.ok))
                Text(c.t, color = if (c.done) C.mut else C.ink)
            }
        }
    }
    if (items.isNotEmpty() || can) {
        Gap(10); HorizontalDivider(color = C.line); Gap(6)
        H2("ציוד")
        if (items.isEmpty()) Muted("לא נופק ציוד.")
        items.forEachIndexed { i, it ->
            Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("${it.qty} × ${it.name}", color = C.ink, fontWeight = FontWeight.Medium)
                    if (it.kind == "loan") Muted(if (it.returned) "הוחזר " + fmtStamp(it.returnedAt) + (st.un(it.returnedBy).takeIf { n -> n.isNotBlank() }?.let { n -> " · $n" } ?: "") else "מושאל – טרם הוחזר", 12)
                    else Muted("חד פעמי – ללא החזרה", 12)
                }
                if (it.kind == "loan") Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable(enabled = can) {
                    save("return", i = items.mapIndexed { j, x -> if (j == i) x.copy(returned = !x.returned, returnedAt = if (!x.returned) nowStr() else null, returnedBy = if (!x.returned) me.id else null) else x },
                        ok = if (!it.returned) "סומן כהוחזר" else null)
                }) {
                    Checkbox(it.returned, null, enabled = can, colors = CheckboxDefaults.colors(checkedColor = C.ok))
                    Text("הוחזר", color = if (it.returned) C.ok else C.wa, fontSize = 13.sp)
                }
            }
        }
        if (can) {
            if (editItems) {
                Card {
                    ItemsEditor(items) { save("items", i = it) }
                    DarkButton("סיום עריכת ציוד") { editItems = false }
                }
            } else DarkButton(if (items.isEmpty()) "+ ניפוק ציוד" else "עריכת ציוד") { editItems = true }
        }
        if (items.any { it.kind == "loan" }) {
            Gap(8); Text("למי הושאל", color = C.gold, fontWeight = FontWeight.Medium)
            val l = loan
            if (l == null || l.name.isBlank()) Text("טרם הוזן שואל", color = C.wa)
            else {
                Line("שם", l.name); Line("יחידה", l.unit); Line("טלפון", l.phone)
                Line("להחזיר עד", l.due?.let { it.format(L.DAY) + if (it.isBefore(L.today()) && t.outstanding.isNotEmpty()) " · באיחור" else "" } ?: "")
                val img = remember(l.sig) { Img.decode(l.sig) }
                if (img != null) {
                    Muted("נחתם " + fmtStamp(l.signedAt) + (st.un(l.signedBy).takeIf { it.isNotBlank() }?.let { " · הוחתם על ידי $it" } ?: ""), 12)
                    Image(img, "חתימה", Modifier.fillMaxWidth().height(80.dp).clip(RoundedCornerShape(8.dp)).background(Color.White), contentScale = ContentScale.Fit)
                }
            }
            if (can) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                DarkButton(if (l == null) "פרטי השואל" else "עריכת פרטי השואל") { editLoan = true }
                if (l != null && l.name.isNotBlank()) DarkButton(if (l.sig == null) "החתמת השואל" else "חתימה מחדש") { sign = true }
            }
        }
    }
    if (editLoan) {
        val l0 = loan
        var n by remember { mutableStateOf(l0?.name ?: "") }
        var u by remember { mutableStateOf(l0?.unit ?: "") }
        var ph by remember { mutableStateOf(l0?.phone ?: "") }
        var due by remember { mutableStateOf(l0?.due) }
        AlertDialog(
            onDismissRequest = { editLoan = false }, containerColor = C.card,
            title = { Text("למי הושאל הציוד", color = C.gl) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Field("שם השואל", n, { n = it })
                    Field("יחידה", u, { u = it })
                    Field("טלפון", ph, { ph = it.filter { c -> c.isDigit() || c == '-' }.take(20) })
                    DateField("להחזיר עד (לא חובה)", due) { due = it }
                }
            },
            confirmButton = {
                TextButton({
                    if (n.isBlank()) toast(ctx, "חסר שם השואל")
                    else { editLoan = false; save("loan", l = Loan(n.trim(), u.trim(), ph.trim(), due, l0?.sig, l0?.signedAt, l0?.signedBy), ok = "פרטי השואל נשמרו") }
                }) { Text("שמירה") }
            },
            dismissButton = { TextButton({ editLoan = false }) { Text("ביטול") } },
        )
    }
    if (sign) loan?.let { l ->
        SignatureDialog(l.name, { sign = false }) { png ->
            sign = false
            save("signature", l = l.copy(sig = png, signedAt = nowStr(), signedBy = me.id), ok = "החתימה נשמרה")
        }
    }
}

// ---------------------------------------------------------------- equipment on loan (staff tab)

@Composable
fun EquipmentScreen(st: St) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val me = st.me!!
    var f by remember { mutableStateOf("out") }
    val today = L.today()
    val out = st.loansOut().sortedBy { it.loan?.due ?: LocalDate.MAX }
    val late = out.filter { it.loan?.due?.isBefore(today) == true }
    val back = st.tasks.filter { t -> t.items.any { it.kind == "loan" } && t.outstanding.isEmpty() }.sortedByDescending { it.updated }
    Page {
        H1("ציוד מושאל")
        Muted("ציוד שנופק במשימות וצריך לחזור ללוגיסטיקה. סימון \"הוחזר\" נשמר ביומן הפעילות.", 13)
        Chips {
            Chip("בחוץ · ${out.size}", f == "out") { f = "out" }
            Chip("באיחור · ${late.size}", f == "late") { f = "late" }
            Chip("הוחזר · ${back.size}", f == "back") { f = "back" }
        }
        val l = when (f) { "late" -> late; "back" -> back; else -> out }
        if (l.isEmpty()) Muted("אין ציוד להצגה.")
        l.forEach { t ->
            val lt = t.loan?.due?.isBefore(today) == true && t.outstanding.isNotEmpty()
            Card(accent = if (lt) C.er else if (t.outstanding.isEmpty()) C.ok else C.blue) {
                Text(t.title, color = C.ink, fontWeight = FontWeight.Medium)
                t.loan?.let { Muted("שואל: " + listOf(it.name, it.unit, it.phone).filter { x -> x.isNotBlank() }.joinToString(" · ")) }
                    ?: Text("טרם הוזן שואל", color = C.wa, fontSize = 13.sp)
                t.loan?.due?.let { Text("להחזיר עד " + it.format(L.DAY) + if (lt) " · באיחור" else "", color = if (lt) C.er else C.mut, fontSize = 13.sp) }
                if (t.loan?.sig != null) Tag("נחתם", C.ok) else if (t.loan != null) Tag("לא נחתם", C.wa)
                t.items.forEachIndexed { i, it ->
                    if (it.kind == "loan") Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().clickable {
                        val items = t.items.mapIndexed { j, x -> if (j == i) x.copy(returned = !x.returned, returnedAt = if (!x.returned) nowStr() else null, returnedBy = if (!x.returned) me.id else null) else x }
                        scope.act(ctx, st, if (!it.returned) "סומן כהוחזר" else null) { Repo.saveWork(t, t.checklist, items, t.loan, "return") }
                    }) {
                        Checkbox(it.returned, null, colors = CheckboxDefaults.colors(checkedColor = C.ok))
                        Text("${it.qty} × ${it.name}", color = if (it.returned) C.mut else C.ink)
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- recurring tasks

@Composable
fun RecurringScreen(st: St, back: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val doms = st.myDoms()
    var edit by remember { mutableStateOf<Recurring?>(null) }
    var form by remember { mutableStateOf(false) }
    Page {
        Row(verticalAlignment = Alignment.CenterVertically) { H1("משימות חוזרות"); Box(Modifier.weight(1f)); DarkButton("חזרה") { back() } }
        Muted("המשימות נפתחות אוטומטית לשבוע הקרוב, כשמנהל פותח את האפליקציה. הן מופיעות אצל המבצע תחת \"מתוכננות\".", 13)
        Gap(6)
        if (!form) GoldButton("+ כלל חדש", Modifier.fillMaxWidth()) { edit = null; form = true }
        if (form) {
            val r = edit
            var title by remember(r?.id) { mutableStateOf(r?.title ?: "") }
            var desc by remember(r?.id) { mutableStateOf(r?.description ?: "") }
            var dom by remember(r?.id) { mutableStateOf(r?.domainId ?: doms.firstOrNull()?.id) }
            var urg by remember(r?.id) { mutableStateOf(r?.urgency ?: "normal") }
            var who by remember(r?.id) { mutableStateOf(r?.assigneeId) }
            var time by remember(r?.id) { mutableStateOf(r?.startTime?.let { java.time.LocalTime.parse(it) }) }
            var freq by remember(r?.id) { mutableStateOf(r?.freq ?: "weekly") }
            var days by remember(r?.id) { mutableStateOf(r?.days?.toSet() ?: setOf(0)) }
            var mdays by remember(r?.id) { mutableStateOf(if (r?.freq == "monthly") r.days.joinToString(",") else "1") }
            var checks by remember(r?.id) { mutableStateOf(r?.checklist?.joinToString("\n") { it.t } ?: "") }
            var veh by remember(r?.id) { mutableStateOf(r?.vehicleId) }
            Card {
                H2(if (r == null) "כלל חדש" else "עריכת כלל")
                Field("כותרת", title, { title = it })
                Field("פירוט (לא חובה)", desc, { desc = it }, lines = 2)
                Picker("תחום", doms.map { it.id to st.dn(it.id) }, dom) { dom = it; who = null; veh = null }
                Picker("דחיפות", L.URGENCY.toList(), urg) { urg = it }
                Picker("מבצע", listOf<Pair<String?, String>>(null to "ללא") + st.assignable(st.dom(dom)).map { it.id to it.name }, who) { who = it }
                VehiclePicker(st, dom, veh) { veh = it }
                Muted("תדירות")
                Chips {
                    Chip("כל יום", freq == "daily") { freq = "daily" }
                    Chip("שבועי", freq == "weekly") { freq = "weekly" }
                    Chip("חודשי", freq == "monthly") { freq = "monthly" }
                }
                if (freq == "weekly") Chips {
                    listOf("א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳").forEachIndexed { i, n -> Chip(n, i in days) { days = if (i in days) days - i else days + i } }
                }
                if (freq == "monthly") Field("ימים בחודש (למשל 1,15)", mdays, { mdays = it.filter { c -> c.isDigit() || c == ',' } })
                TimeField("שעת התחלה", time) { time = it }
                Field("שלבי ביצוע (שורה לכל שלב, לא חובה)", checks, { checks = it }, lines = 3)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    GoldButton("שמירה", Modifier.weight(1f)) {
                        val d = st.dom(dom)
                        val dl = when (freq) { "daily" -> emptyList(); "weekly" -> days.sorted(); else -> mdays.split(",").mapNotNull { it.trim().toIntOrNull() }.filter { it in 1..31 }.distinct() }
                        when {
                            title.isBlank() || d == null -> toast(ctx, "חסרים כותרת או תחום")
                            freq != "daily" && dl.isEmpty() -> toast(ctx, "יש לבחור ימים")
                            else -> {
                                form = false
                                scope.act(ctx, st, "הכלל נשמר. המשימות ייפתחו בכניסה הבאה של מנהל") {
                                    Repo.saveRecurring(r, mapOf(
                                        "title" to title.trim(), "description" to desc.trim(), "urgency" to urg, "assigneeId" to who,
                                        "requiresApproval" to (r?.requiresApproval ?: false), "checklist" to parseChecklist(checks).map { it.map() },
                                        "startTime" to L.timeStr(time), "vehicleId" to veh, "freq" to freq, "days" to dl, "active" to (r?.active ?: true),
                                    ), d)
                                }
                            }
                        }
                    }
                    DarkButton("ביטול") { form = false }
                }
            }
        }
        if (st.recurring.isEmpty()) Muted("אין משימות חוזרות.")
        st.recurring.forEach { r ->
            Card(accent = if (r.active) C.gold else C.mut) {
                Text(r.title + if (r.active) "" else " (מושהה)", color = C.ink, fontWeight = FontWeight.Medium)
                Muted(r.label() + " · " + st.dn(r.domainId) + (st.un(r.assigneeId).takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""))
                r.lastGen?.let { Muted("נפתחו משימות עד " + it.format(L.DAY), 12) }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DarkButton("עריכה") { edit = r; form = true }
                    DarkButton(if (r.active) "השהיה" else "הפעלה", color = if (r.active) C.wa else C.ok) {
                        val d = st.dom(r.domainId)
                        if (d != null) scope.act(ctx, st, null) {
                            Repo.saveRecurring(r, mapOf(
                                "title" to r.title, "description" to r.description, "urgency" to r.urgency, "assigneeId" to r.assigneeId,
                                "requiresApproval" to r.requiresApproval, "checklist" to r.checklist.map { it.map() }, "startTime" to r.startTime,
                                "vehicleId" to r.vehicleId, "freq" to r.freq, "days" to r.days, "active" to !r.active,
                            ), d)
                        }
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- vehicle log

@Composable
fun VehicleLogDialog(st: St, v: Vehicle, close: () -> Unit) {
    val ctx = LocalContext.current
    var log by remember(v.id) { mutableStateOf<List<VLog>?>(null) }
    var reload by remember { mutableStateOf(0) }
    var type by remember { mutableStateOf("km") }
    var km by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    LaunchedEffect(v.id, reload) { log = runCatching { Repo.vehicleLog(v) }.getOrElse { emptyList() } }
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text("יומן רכב: " + v.label, color = C.gl, fontSize = 16.sp) },
        text = {
            Column(Modifier.heightIn(max = 560.dp).verticalScroll(rememberScrollState())) {
                Line("טסט בתוקף עד", v.testExpiry?.format(L.DAY) ?: "")
                Line("ביטוח בתוקף עד", v.insuranceExpiry?.format(L.DAY) ?: "")
                Line("טיפול הבא בקילומטראז'", v.serviceKm?.toString() ?: "")
                Line("קילומטראז' אחרון", st.km[v.id]?.toString() ?: "")
                Gap(6); H2("רישום חדש")
                Chips { LOGTYPE.forEach { (k, n) -> Chip(n, type == k) { type = k } } }
                if (type != "note") Field("קילומטראז'", km, { km = it.filter { c -> c.isDigit() }.take(7) })
                Field("הערה", note, { note = it })
                DarkButton("הוספה") {
                    val k = km.toLongOrNull()
                    if (type == "km" && k == null) toast(ctx, "חסר קילומטראז'")
                    else appScope.launch {
                        try { Repo.addLog(v, type, if (type == "note") null else k, note); toast(ctx.applicationContext, "נרשם"); km = ""; note = ""; reload++; st.load() }
                        catch (e: kotlinx.coroutines.CancellationException) { throw e }
                        catch (e: Exception) { toast(ctx.applicationContext, heb(e)) }
                    }
                }
                Gap(8); H2("היסטוריה")
                val l = log
                when {
                    l == null -> Muted("טוען...")
                    l.isEmpty() -> Muted("אין רישומים.")
                    else -> l.forEach { e ->
                        Text(fmtFull(e.created) + " · " + (LOGTYPE[e.type] ?: e.type) + (e.km?.let { " · $it ק\"מ" } ?: ""), color = C.ink, fontSize = 13.sp)
                        Muted(listOf(st.un(e.by), e.note).filter { it.isNotBlank() }.joinToString(" · "), 12)
                    }
                }
            }
        },
        confirmButton = { TextButton(close) { Text("סגירה") } },
    )
}


// ---------------------------------------------------------------- weekly summary

@Composable
fun WeeklySummary(st: St) {
    val since = System.currentTimeMillis() - 7L * 86_400_000
    val opened = st.tasks.count { it.created >= since }
    val done = st.tasks.count { it.status == "done" && it.updated >= since }
    val late = st.tasks.count { it.open && !it.scheduled && it.sla() == "breach" }
    val loans = st.loansOut().sumOf { it.outstanding.size }
    val load = st.tasks.filter { it.open && !it.scheduled && it.assigneeId != null }.groupingBy { it.assigneeId!! }.eachCount()
        .toList().sortedByDescending { it.second }.take(5)
    Card(accent = C.blue) {
        H2("סיכום שבועי · 7 ימים אחרונים")
        Line("נפתחו", "$opened"); Line("הושלמו", "$done"); Line("פתוחות בחריגה כעת", "$late"); Line("פריטים מושאלים בחוץ", "$loans")
        if (load.isNotEmpty()) {
            Gap(4); Text("העמוסים ביותר (משימות פתוחות)", color = C.gl, fontSize = 13.sp)
            load.forEach { (id, n) -> Line(st.un(id).ifBlank { "?" }, "$n") }
        }
    }
}

/** Manager alerts on the home screen: deadlines soon, overdue loans, vehicle papers and service. */
@Composable
fun AlertsCard(st: St, go: (String) -> Unit) {
    val me = st.me ?: return
    val now = System.currentTimeMillis()
    val soon = st.tasks.filter { t -> t.open && t.deadlineMs?.let { it in now..(now + 2 * 3_600_000) } == true && (me.isStaff || t.assigneeId == me.id) }
    val lateLoans = if (me.isStaff) st.loansOut().filter { it.loan?.due?.isBefore(L.today()) == true } else emptyList()
    val veh = if (me.isStaff) st.vehicleAlerts() else emptyList()
    if (soon.isEmpty() && lateLoans.isEmpty() && veh.isEmpty()) return
    Card(accent = C.wa) {
        H2("לתשומת לב")
        soon.forEach { Text("• דד ליין בעוד פחות משעתיים: " + it.title + " (" + it.deadlineLabel() + ")", color = C.wa, fontSize = 13.sp) }
        lateLoans.forEach { Text("• ציוד באיחור: " + it.title + " · " + (it.loan?.name ?: ""), color = C.er, fontSize = 13.sp, modifier = Modifier.clickable { go("equipment") }) }
        veh.forEach { Text("• $it", color = C.wa, fontSize = 13.sp) }
    }
}
