package com.mafat.logistics

import android.Manifest
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.AccountBox
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Shared screen state: who I am and everything I am allowed to see. */
class St {
    var me by mutableStateOf<User?>(null)
    var doms by mutableStateOf(listOf<Domain>())
    var users by mutableStateOf(listOf<User>())
    var tasks by mutableStateOf(listOf<Task>())
    var intake by mutableStateOf(listOf<Intake>())
    var vehicles by mutableStateOf(listOf<Vehicle>())
    var templates by mutableStateOf(listOf<Template>())
    var recurring by mutableStateOf(listOf<Recurring>())
    var km by mutableStateOf(mapOf<String, Long>())
    private var generatedOn: java.time.LocalDate? = null
    var loading by mutableStateOf(false)

    suspend fun load() {
        val m = Repo.me() ?: return
        me = m
        doms = Repo.domains()
        users = if (m.isStaff) Repo.users() else emptyList()
        tasks = Repo.tasks(m, doms)
        intake = if (m.isStaff) Repo.intake(m, doms) else emptyList()
        vehicles = runCatching { Repo.vehicles() }.getOrDefault(emptyList())
        if (m.isStaff) {
            templates = runCatching { Repo.templates() }.getOrDefault(emptyList())
            recurring = runCatching { Repo.recurring(m, doms) }.getOrDefault(emptyList())
            km = vehicles.filter { it.active }.mapNotNull { v -> runCatching { Repo.lastKm(v) }.getOrNull()?.let { v.id to it } }.toMap()
            // recurring tasks for the coming week: opened by the first manager who opens the app that day
            if (generatedOn != L.today()) {
                generatedOn = L.today()
                val made = runCatching { Repo.generateRecurring(recurring, doms, tasks.map { it.id }.toSet()) }.getOrDefault(0)
                if (made > 0) { tasks = Repo.tasks(m, doms); recurring = runCatching { Repo.recurring(m, doms) }.getOrDefault(recurring) }
            }
        }
    }

    /** Vehicle warnings: test / insurance expiring within 30 days (or expired), service due by odometer. */
    fun vehicleAlerts(): List<String> {
        val today = L.today()
        return vehicles.filter { it.active }.flatMap { v ->
            listOfNotNull(
                v.testExpiry?.takeIf { !it.isAfter(today.plusDays(30)) }?.let { v.label + ": טסט " + (if (it.isBefore(today)) "פג ב־" else "פג ב־") + it.format(L.DAY) },
                v.insuranceExpiry?.takeIf { !it.isAfter(today.plusDays(30)) }?.let { v.label + ": ביטוח פג ב־" + it.format(L.DAY) },
                v.serviceKm?.let { s -> km[v.id]?.takeIf { it >= s - 500 }?.let { v.label + ": טיפול ב־$s ק\"מ (כעת $it)" } },
            )
        }
    }
    /** Loaned equipment still out, per task. */
    fun loansOut() = tasks.filter { it.outstanding.isNotEmpty() }

    fun veh(id: String?) = vehicles.find { it.id == id }
    /** Living users (deleted ones stay only for names in history). */
    val people get() = users.filter { !it.deleted }
    /** A domain is a vehicle domain when it, or a parent, has "רכב" in its name. */
    fun isVehicleDom(id: String?): Boolean = dom(id)?.path?.any { p -> doms.find { it.id == p }?.name?.contains("רכב") == true } == true
    /** Top-level domain name, for the analysis by area. */
    fun rootName(id: String?): String = dom(id)?.path?.firstOrNull()?.let { r -> doms.find { it.id == r }?.name } ?: "ללא תחום"
    /** Staff a manager can give a staff task to. */
    fun staffPeople() = people.filter { it.active && it.isStaff }

    fun dom(id: String?) = doms.find { it.id == id }
    fun dn(id: String?): String = dom(id)?.let { d -> d.path.mapNotNull { p -> doms.find { it.id == p }?.name }.joinToString(" › ") } ?: ""
    fun un(id: String?): String = when {
        id == null -> ""
        id == me?.id -> me!!.name
        else -> users.find { it.id == id }?.let { it.name + if (it.deleted) " (נמחק)" else "" } ?: ""
    }

    /** Domains I can use: all for the super-admin, otherwise my domains and everything under them. */
    fun myDoms(): List<Domain> {
        val m = me ?: return emptyList()
        return doms.filter { !it.hidden && (m.isSuper || it.path.any { p -> p in m.domainIds }) }
            .sortedBy { dn(it.id) }
    }

    /** Who can receive a task in this domain (matches the server rule). */
    fun assignable(d: Domain?): List<User> {
        val m = me ?: return emptyList()
        if (d == null) return emptyList()
        return users.filter { it.active && (m.isSuper || it.domainIds.any { x -> x in d.path }) }
    }
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33) {
            registerForActivityResult(ActivityResultContracts.RequestPermission()) {}.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        setContent {
            AppTheme {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    Box(Modifier.fillMaxSize().background(C.bg)) { Root() }
                }
            }
        }
    }
}

fun toast(ctx: android.content.Context, m: String) = Toast.makeText(ctx, m, Toast.LENGTH_LONG).show()

/** App-wide scope: actions keep running even when the form or dialog that started them closes. */
val appScope = CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Main.immediate)

/** Runs an action, shows the Hebrew error or the success message, and reloads.
 *  Runs in [appScope], not in the caller's composition scope, so closing a form
 *  or dialog right after the action no longer cancels the save or the reload. */
@Suppress("UnusedReceiverParameter")
fun CoroutineScope.act(ctx: android.content.Context, st: St, okMsg: String?, block: suspend () -> Unit) = appScope.launch {
    val app = ctx.applicationContext
    try {
        block(); okMsg?.let { toast(app, it) }; st.load()
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        toast(app, heb(e))
    }
}

@Composable
fun Root() {
    val st = remember { St() }
    var phase by remember { mutableStateOf("start") } // start, setup, login, app
    LaunchedEffect(Unit) {
        phase = try {
            if (Repo.uid() != null && Repo.me()?.active == true) { st.load(); "app" }
            else if (!Repo.setupDone()) "setup" else "login"
        } catch (e: Exception) { "login" }
    }
    when (phase) {
        "start" -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = C.gold) }
        "setup" -> SetupScreen(st) { phase = "app" }
        "login" -> LoginScreen(st) { phase = "app" }
        else -> MainScreen(st) { phase = "login" }
    }
}

@Composable
fun Logos(big: Boolean) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
        Image(painterResource(R.drawable.logo_mpt), "מפא״ת", Modifier.height(if (big) 130.dp else 70.dp))
    }
}

@Composable
fun FootLogos() = Row(Modifier.fillMaxWidth().padding(top = 14.dp), horizontalArrangement = Arrangement.Center) {
    Image(painterResource(R.drawable.logo_mod), "משרד הביטחון", Modifier.height(46.dp))
    Spacer(Modifier.width(12.dp))
    Image(painterResource(R.drawable.logo_idf), "צה״ל", Modifier.height(46.dp))
}

@Composable
fun LoginScreen(st: St, done: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var u by remember { mutableStateOf("") }
    var p by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().background(C.blk).statusBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Gap(30); Logos(true); Gap(8)
        H1("מערכת שליטה, ניהול ובקרה")
        Text("מדור לוגיסטיקה", color = C.gl); Gap(18)
        Field("שם משתמש", u, { u = it })
        PasswordField("סיסמה", p) { p = it }
        Text(err, color = C.er, fontSize = 13.sp, modifier = Modifier.height(22.dp))
        GoldButton(if (busy) "מתחבר..." else "כניסה", Modifier.fillMaxWidth().height(48.dp), enabled = !busy) {
            busy = true; err = ""
            scope.launch {
                try { Repo.login(u, p); st.load(); done() } catch (e: Exception) { err = heb(e) }
                busy = false
            }
        }
        Gap(16); Muted("מערכת בלמ״ס בלבד"); FootLogos()
    }
}

/** First run on a new Firebase project: create the first super-admin. */
@Composable
fun SetupScreen(st: St, done: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var u by remember { mutableStateOf("") }
    var p by remember { mutableStateOf("") }
    var p2 by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().background(C.blk).statusBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Gap(20); Logos(false); Gap(8)
        H1("הגדרה ראשונית")
        Muted("יצירת מנהל-על ראשון. המסך הזה מופיע פעם אחת בלבד.", 14); Gap(12)
        Field("שם מלא", name, { name = it })
        Field("שם משתמש (אותיות באנגלית וספרות)", u, { u = it })
        PasswordField("סיסמה (10 תווים לפחות)", p) { p = it }
        PasswordField("אימות סיסמה", p2) { p2 = it }
        Text(err, color = C.er, fontSize = 13.sp)
        GoldButton(if (busy) "יוצר..." else "יצירה וכניסה", Modifier.fillMaxWidth().height(48.dp), enabled = !busy) {
            err = when {
                name.isBlank() -> "חסר שם"
                !Repo.validUsername(u) -> "שם משתמש: 3 עד 32 תווים, אותיות באנגלית, ספרות, נקודה או מקף"
                p.length < 10 -> "הסיסמה קצרה מ־10 תווים"
                p != p2 -> "הסיסמאות לא זהות"
                else -> ""
            }
            if (err.isEmpty()) {
                busy = true
                scope.launch {
                    try { Repo.bootstrap(u, name, p); st.load(); done() } catch (e: Exception) { err = heb(e) }
                    busy = false
                }
            }
        }
    }
}

@Composable
fun MainScreen(st: St, loggedOut: () -> Unit) {
    val me = st.me ?: return
    val scope = rememberCoroutineScope()
    val tabs = buildList {
        add(Triple("home", "בית", Icons.Filled.Home))
        add(Triple("tasks", "משימות", Icons.Filled.List))
        if (me.isStaff) add(Triple("staff", "משימות סגל", Icons.Filled.AccountBox))
        add(Triple("intake", "קליטה", Icons.Filled.Email))
        if (me.isStaff) add(Triple("equipment", "ציוד מושאל", Icons.Filled.ShoppingCart))
        if (me.isStaff) add(Triple("soldiers", "חיילים", Icons.Filled.Person))
        if (me.isStaff) add(Triple("reports", "דוחות", Icons.Filled.Info))
        if (me.isSuper) add(Triple("admin", "ניהול", Icons.Filled.Build))
    }
    var tab by remember { mutableStateOf("home") }
    var settings by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().background(C.blk).statusBarsPadding().padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Image(painterResource(R.drawable.logo_mpt), null, Modifier.size(34.dp))
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text(me.name, color = C.ink, fontWeight = FontWeight.Medium)
                Text(L.ROLES[me.role] ?: "", color = C.mut, fontSize = 12.sp)
            }
            IconButton({ st.loading = true; scope.launch { runCatching { st.load() }; st.loading = false } }) {
                if (st.loading) CircularProgressIndicator(Modifier.size(20.dp), color = C.gold, strokeWidth = 2.dp)
                else Icon(Icons.Filled.Refresh, "רענון", tint = C.gl)
            }
            IconButton({ settings = true }) { Icon(Icons.Filled.AccountCircle, "הגדרות", tint = C.gl) }
        }
        // side menu on the right (the screen is right-to-left, so "start" is the right edge)
        Row(Modifier.weight(1f).fillMaxWidth()) {
            NavigationRail(
                containerColor = C.blk,
                modifier = Modifier.width(76.dp).fillMaxHeight().navigationBarsPadding().verticalScroll(rememberScrollState()),
            ) {
                tabs.forEach { (k, label, icon) ->
                    NavigationRailItem(
                        selected = tab == k && !settings, onClick = { tab = k; settings = false },
                        icon = { Icon(icon, null) },
                        label = { Text(label, fontSize = 11.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center, lineHeight = 12.sp) },
                        colors = NavigationRailItemDefaults.colors(
                            selectedIconColor = Color(0xFF1A1405), indicatorColor = C.gold, selectedTextColor = C.gl,
                            unselectedIconColor = C.mut, unselectedTextColor = C.mut,
                        ),
                    )
                }
            }
            Box(Modifier.weight(1f).fillMaxHeight().navigationBarsPadding()) {
                if (settings) SettingsScreen(st, { settings = false }) { loggedOut() }
                else when (tab) {
                    "home" -> HomeScreen(st) { tab = it }
                    "tasks" -> TasksScreen(st)
                    "staff" -> StaffTasksScreen(st)
                    "intake" -> IntakeScreen(st)
                    "soldiers" -> SoldiersScreen(st)
                    "equipment" -> EquipmentScreen(st)
                    "reports" -> ReportsScreen(st)
                    "admin" -> AdminScreen(st)
                }
            }
        }
    }
}

/** Standard scrolling page body. */
@Composable
fun Page(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(PaddingValues(16.dp))) {
        content(); Gap(30)
    }
}

@Composable
fun Kpi(n: Int, label: String, c: Color, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null) {
    Card(modifier.padding(horizontal = 3.dp), onClick = onClick, accent = c) {
        Text("$n", color = C.gl, fontSize = 28.sp, fontWeight = FontWeight.Bold)
        Muted(label)
    }
}

@Composable
fun HomeScreen(st: St, go: (String) -> Unit) {
    val me = st.me!!
    val open = st.tasks.filter { it.open && !it.scheduled }
    val planned = st.tasks.filter { it.scheduled }.sortedBy { it.startMs }
    Page {
        H1("שלום, ${me.name}")
        val toMe = st.tasks.count { it.staffTask && it.open && it.assigneeId == me.id }
        if (toMe > 0) Card(onClick = { go("staff") }, accent = C.blue) { Text("יש לך $toMe משימות סגל פתוחות", color = C.blue, fontWeight = FontWeight.Medium) }
        AlertsCard(st, go)
        Muted(dow(L.today()) + ", " + L.today().format(L.DAY), 14); Gap()
        Row {
            Kpi(open.size, "משימות פתוחות", C.gold, Modifier.weight(1f)) { go("tasks") }
            Kpi(open.count { it.urgency in setOf("urgent", "critical") }, "דחופות", C.wa, Modifier.weight(1f)) { go("tasks") }
        }
        Row {
            Kpi(open.count { it.sla() == "breach" }, "חריגות זמן טיפול", C.er, Modifier.weight(1f)) { go("tasks") }
            Kpi(planned.size, "מתוכננות", C.blue, Modifier.weight(1f)) { go("tasks") }
        }
        if (me.isStaff) Row {
            Kpi(st.tasks.count { it.status == "pending_approval" }, "ממתינות לאישור", C.gold, Modifier.weight(1f)) { go("tasks") }
            Kpi(st.intake.count { it.status == "new" }, "בקשות בקליטה", C.gold, Modifier.weight(1f)) { go("intake") }
        }
        Gap(); H2(if (me.isStaff) "משימות פתוחות" else "המשימות הפתוחות שלי")
        if (open.isEmpty()) Muted("אין משימות פתוחות.")
        open.take(10).forEach { TaskCard(st, it) }
        if (planned.isNotEmpty()) {
            Gap(); H2("מתוכננות בקרוב")
            planned.take(5).forEach { TaskCard(st, it) }
        }
    }
}
