package com.mafat.logistics

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneOffset

object C {
    val bg = Color(0xFF0E0E0E)
    val blk = Color(0xFF0A0A0A)
    val card = Color(0xFF17171A)
    val ink = Color(0xFFEFE9D8)
    val mut = Color(0xFF9A9588)
    val line = Color(0xFF2A2824)
    val gold = Color(0xFFD8B260)
    val gl = Color(0xFFF6E3A8)
    val ok = Color(0xFF5FB38C)
    val wa = Color(0xFFE0AE4A)
    val er = Color(0xFFD0675A)
    val sf = Color(0xFF1F1E1C)
    val blue = Color(0xFF7FA7D9)
    val goldGrad = Brush.horizontalGradient(listOf(Color(0xFFC9A24E), Color(0xFFF6E3A8)))
}

val Heebo = FontFamily(
    Font(R.font.heebo_light, FontWeight.Light),
    Font(R.font.heebo_regular, FontWeight.Normal),
    Font(R.font.heebo_medium, FontWeight.Medium),
    Font(R.font.heebo_medium, FontWeight.Bold),
)

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    val base = MaterialTheme.typography
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = C.gold, onPrimary = Color(0xFF1A1405), background = C.bg, surface = C.card,
            onSurface = C.ink, onBackground = C.ink, surfaceVariant = C.sf, onSurfaceVariant = C.mut,
            outline = C.line, secondaryContainer = Color(0xFF3A3118), onSecondaryContainer = C.gl,
            surfaceContainerHigh = C.card, surfaceContainer = C.card,
        ),
        typography = base.copy(
            bodyLarge = base.bodyLarge.copy(fontFamily = Heebo), bodyMedium = base.bodyMedium.copy(fontFamily = Heebo),
            bodySmall = base.bodySmall.copy(fontFamily = Heebo), titleLarge = base.titleLarge.copy(fontFamily = Heebo),
            titleMedium = base.titleMedium.copy(fontFamily = Heebo), labelLarge = base.labelLarge.copy(fontFamily = Heebo),
            labelMedium = base.labelMedium.copy(fontFamily = Heebo), labelSmall = base.labelSmall.copy(fontFamily = Heebo),
            headlineSmall = base.headlineSmall.copy(fontFamily = Heebo),
        ),
        content = content,
    )
}

@Composable
fun H1(t: String) = Text(
    t, style = TextStyle(brush = C.goldGrad, fontSize = 25.sp, fontWeight = FontWeight.Bold, fontFamily = Heebo),
    modifier = Modifier.padding(bottom = 2.dp),
)

@Composable
fun H2(t: String) = Text(t, color = C.ink, fontSize = 17.sp, fontWeight = FontWeight.Medium, modifier = Modifier.padding(bottom = 6.dp))

@Composable
fun Muted(t: String, size: Int = 13) = Text(t, color = C.mut, fontSize = size.sp)

@Composable
fun Card(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, accent: Color? = null, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    var m = modifier.fillMaxWidth().padding(vertical = 5.dp).background(C.card, shape).border(1.dp, C.line, shape)
    if (onClick != null) m = m.clickable { onClick() }
    Row(m) {
        if (accent != null) Box(Modifier.width(4.dp).height(64.dp).background(accent, RoundedCornerShape(topStart = 16.dp, bottomStart = 16.dp)))
        Column(Modifier.padding(14.dp).fillMaxWidth(), content = content)
    }
}

@Composable
fun Tag(t: String, c: Color = C.mut) = Text(
    t, color = c, fontSize = 12.sp, fontWeight = FontWeight.Medium,
    modifier = Modifier.background(c.copy(alpha = 0.14f), RoundedCornerShape(99.dp)).padding(horizontal = 10.dp, vertical = 2.dp),
)

@Composable
fun GoldButton(t: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) = Button(
    onClick, modifier, enabled = enabled, shape = RoundedCornerShape(10.dp),
    colors = ButtonDefaults.buttonColors(containerColor = C.gold, contentColor = Color(0xFF1A1405)),
) { Text(t, fontWeight = FontWeight.Medium) }

@Composable
fun DarkButton(t: String, modifier: Modifier = Modifier, color: Color = C.gl, onClick: () -> Unit) = OutlinedButton(
    onClick, modifier, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, Color(0xFF3A3118)),
    colors = ButtonDefaults.outlinedButtonColors(containerColor = C.blk, contentColor = color),
) { Text(t, fontSize = 13.sp) }

@Composable
fun Field(label: String, v: String, onV: (String) -> Unit, lines: Int = 1, password: Boolean = false, modifier: Modifier = Modifier) =
    OutlinedTextField(
        v, onV, label = { Text(label) }, singleLine = lines == 1, minLines = lines,
        visualTransformation = if (password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        modifier = modifier.fillMaxWidth().padding(vertical = 3.dp), shape = RoundedCornerShape(10.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = C.gold, unfocusedBorderColor = C.line, focusedLabelColor = C.gold,
            cursorColor = C.gold, focusedContainerColor = C.sf, unfocusedContainerColor = C.sf,
        ),
    )

/** A simple drop-down: label + current value, opens a menu. */
@Composable
fun <T> Picker(label: String, options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Muted(label)
        Box {
            OutlinedButton(
                { open = true }, Modifier.fillMaxWidth(), shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, C.line),
                colors = ButtonDefaults.outlinedButtonColors(containerColor = C.sf, contentColor = C.ink),
            ) { Text(options.find { it.first == selected }?.second ?: "בחירה", modifier = Modifier.fillMaxWidth()) }
            DropdownMenu(open, { open = false }) {
                options.forEach { (k, v) -> DropdownMenuItem(text = { Text(v) }, onClick = { onSelect(k); open = false }) }
            }
        }
    }
}

@Composable
fun Chip(t: String, on: Boolean, onClick: () -> Unit) = Text(
    t, color = if (on) C.gl else C.ink, fontSize = 14.sp,
    modifier = Modifier.padding(3.dp).border(1.dp, if (on) C.gold else C.line, RoundedCornerShape(99.dp))
        .background(if (on) Color(0xFF2A2312) else C.card, RoundedCornerShape(99.dp))
        .clickable { onClick() }.padding(horizontal = 14.dp, vertical = 6.dp),
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Chips(content: @Composable () -> Unit) = FlowRow(Modifier.fillMaxWidth().padding(vertical = 6.dp)) { content() }

/**
 * The new date field: when the task should be carried out.
 * Empty = right away. A future date makes the task "planned" until that day.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun DateField(label: String, value: LocalDate?, onChange: (LocalDate?) -> Unit) {
    var pick by remember { mutableStateOf(false) }
    val today = L.today()
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Muted(label)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                when {
                    value == null || !value.isAfter(today) -> "מיידי (היום)"
                    else -> L.dayLabel(value) + " · " + dow(value)
                },
                color = if (value != null && value.isAfter(today)) C.blue else C.ink, fontWeight = FontWeight.Medium,
            )
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Chip("היום", value == null || value == today) { onChange(null) }
            Chip("מחר", value == today.plusDays(1)) { onChange(today.plusDays(1)) }
            Chip("בעוד שבוע", value == today.plusDays(7)) { onChange(today.plusDays(7)) }
            Chip("בחירה בלוח שנה", false) { pick = true }
        }
    }
    if (pick) {
        val st = rememberDatePickerState(
            initialSelectedDateMillis = (value ?: today).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) =
                    !Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate().isBefore(today)
                override fun isSelectableYear(year: Int) = year >= today.year
            },
        )
        DatePickerDialog(
            onDismissRequest = { pick = false },
            confirmButton = {
                TextButton({
                    st.selectedDateMillis?.let {
                        val d = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()
                        onChange(if (d.isAfter(today)) d else null)
                    }
                    pick = false
                }) { Text("אישור") }
            },
            dismissButton = { TextButton({ pick = false }) { Text("ביטול") } },
        ) { DatePicker(st, title = { Text("תאריך ביצוע", Modifier.padding(16.dp)) }) }
    }
}

/** 24-hour clock picker in a dialog. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TimeDialog(title: String, initial: LocalTime?, close: () -> Unit, ok: (LocalTime) -> Unit) {
    val now = LocalTime.now(L.ZONE)
    val st = rememberTimePickerState(initial?.hour ?: now.hour, initial?.minute ?: 0, is24Hour = true)
    AlertDialog(
        onDismissRequest = close, containerColor = C.card,
        title = { Text(title, color = C.gl) },
        text = { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) { TimePicker(st) } },
        confirmButton = { TextButton({ ok(LocalTime.of(st.hour, st.minute)); close() }) { Text("אישור") } },
        dismissButton = { TextButton(close) { Text("ביטול") } },
    )
}

/** Optional hour for the task's start. Empty = from the start of the day. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TimeField(label: String, value: LocalTime?, onChange: (LocalTime?) -> Unit) {
    var pick by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Muted(label)
        Text(value?.format(L.HM) ?: "ללא שעה (מתחילת היום)", color = if (value != null) C.blue else C.ink, fontWeight = FontWeight.Medium)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Chip("ללא שעה", value == null) { onChange(null) }
            Chip("08:00", value == LocalTime.of(8, 0)) { onChange(LocalTime.of(8, 0)) }
            Chip("12:00", value == LocalTime.of(12, 0)) { onChange(LocalTime.of(12, 0)) }
            Chip("בחירת שעה", false) { pick = true }
        }
    }
    if (pick) TimeDialog(label, value, { pick = false }) { onChange(it) }
}

/** Deadline (date + hour) — managers only. Empty = the default handling time for the urgency. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun DeadlineField(value: LocalDateTime?, onChange: (LocalDateTime?) -> Unit) {
    var pickDay by remember { mutableStateOf(false) }
    var day by remember { mutableStateOf<LocalDate?>(null) }
    val today = L.today()
    val endOfDay = LocalTime.of(16, 0)
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Muted("דד ליין (לא חובה)")
        Text(
            value?.let { L.dayLabel(it.toLocalDate()) + " " + it.toLocalTime().format(L.HM) + " · " + dow(it.toLocalDate()) }
                ?: "ללא — לפי זמן הטיפול של הדחיפות",
            color = if (value != null) C.gold else C.ink, fontWeight = FontWeight.Medium,
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Chip("ללא", value == null) { onChange(null) }
            Chip("היום 16:00", value == today.atTime(endOfDay)) { onChange(today.atTime(endOfDay)) }
            Chip("מחר 16:00", value == today.plusDays(1).atTime(endOfDay)) { onChange(today.plusDays(1).atTime(endOfDay)) }
            Chip("בחירת תאריך ושעה", false) { pickDay = true }
        }
    }
    if (pickDay) {
        val st = rememberDatePickerState(
            initialSelectedDateMillis = (value?.toLocalDate() ?: today).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) =
                    !Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate().isBefore(today)
                override fun isSelectableYear(year: Int) = year >= today.year
            },
        )
        DatePickerDialog(
            onDismissRequest = { pickDay = false },
            confirmButton = {
                TextButton({
                    st.selectedDateMillis?.let { day = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }
                    pickDay = false
                }) { Text("המשך לבחירת שעה") }
            },
            dismissButton = { TextButton({ pickDay = false }) { Text("ביטול") } },
        ) { DatePicker(st, title = { Text("תאריך הדד ליין", Modifier.padding(16.dp)) }) }
    }
    day?.let { d -> TimeDialog("שעת הדד ליין", value?.toLocalTime() ?: endOfDay, { day = null }) { onChange(d.atTime(it)) } }
}

fun dow(d: LocalDate): String = listOf("יום שני", "יום שלישי", "יום רביעי", "יום חמישי", "יום שישי", "שבת", "יום ראשון")[d.dayOfWeek.value - 1]

@Composable
fun Gap(h: Int = 10) = Spacer(Modifier.height(h.dp))

@Composable
fun PasswordField(label: String, v: String, onV: (String) -> Unit) = Field(label, v, onV, password = true)
