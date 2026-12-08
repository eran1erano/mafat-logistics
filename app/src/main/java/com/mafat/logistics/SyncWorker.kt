package com.mafat.logistics

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.time.LocalTime
import java.util.concurrent.TimeUnit

/**
 * Runs about every 15 minutes in the background.
 * Soldier: a new task for me, a task returned to me, and on the morning of a planned task's date.
 * Manager: tasks waiting for approval, new intake requests, new SLA breaches.
 */
class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result =
        try { check() } catch (e: Exception) { Result.success() }

    private suspend fun check(): Result {
        val me = runCatching { Repo.me() }.getOrNull() ?: return Result.success()
        if (!me.active) return Result.success()
        val doms = Repo.domains()
        val tasks = Repo.tasks(me, doms)
        val p = applicationContext.getSharedPreferences("seen_${me.id}", Context.MODE_PRIVATE)
        val first = !p.contains("init")
        val ed = p.edit().putBoolean("init", true)

        fun fresh(key: String, ids: Collection<String>): Set<String> {
            val seen = p.getStringSet(key, emptySet()) ?: emptySet()
            ed.putStringSet(key, ids.toSet())
            return if (first) emptySet() else ids.toSet() - seen
        }

        val mine = tasks.filter { it.assigneeId == me.id && it.open }
        val newMine = fresh("mine", mine.map { it.id })
        mine.filter { it.id in newMine }.takeIf { it.isNotEmpty() }?.let { l ->
            Notifier.show(applicationContext, 101, Notifier.CH_TASKS, if (l.size == 1) "משימה חדשה" else "${l.size} משימות חדשות",
                l.map { "• " + it.title + (it.startDate?.let { d -> " (" + L.dayLabel(d) + ")" } ?: "") })
        }
        val returned = fresh("returned", mine.filter { it.status == "returned" }.map { it.id })
        mine.filter { it.id in returned && it.id !in newMine }.takeIf { it.isNotEmpty() }?.let { l ->
            Notifier.show(applicationContext, 102, Notifier.CH_TASKS, "הוחזר לתיקון", l.map { "• " + it.title + if (it.note.isBlank()) "" else " – " + it.note })
        }
        // Morning of the task's date (from 07:00): once per task.
        val today = L.today()
        if (LocalTime.now(L.ZONE).hour >= 7) {
            val due = mine.filter { it.startDate == today }
            val told = p.getStringSet("dayof", emptySet()) ?: emptySet()
            val tell = due.filter { "${it.id}@$today" !in told }
            if (tell.isNotEmpty()) {
                Notifier.show(applicationContext, 103, Notifier.CH_TASKS, "משימות להיום", tell.map { "• " + it.title })
                ed.putStringSet("dayof", (told.filter { it.endsWith("@$today") } + tell.map { "${it.id}@$today" }).toSet())
            }
        }

        if (me.isStaff) {
            val pend = tasks.filter { it.status == "pending_approval" }
            val np = fresh("pending", pend.map { it.id })
            pend.filter { it.id in np }.takeIf { it.isNotEmpty() }?.let { l ->
                Notifier.show(applicationContext, 201, Notifier.CH_MANAGE, "ממתין לאישורך", l.map { "• " + it.title })
            }
            val br = tasks.filter { it.open && it.sla() == "breach" }
            val nb = fresh("breach", br.map { it.id })
            br.filter { it.id in nb }.takeIf { it.isNotEmpty() }?.let { l ->
                Notifier.show(applicationContext, 202, Notifier.CH_MANAGE, "חריגה מזמן הטיפול", l.map { "• " + it.title })
            }
            val inq = Repo.intake(me, doms).filter { it.status == "new" }
            val ni = fresh("intake", inq.map { it.id })
            inq.filter { it.id in ni }.takeIf { it.isNotEmpty() }?.let { l ->
                Notifier.show(applicationContext, 203, Notifier.CH_MANAGE, "בקשה חדשה בתיבת הקליטה", l.map { "• " + it.title })
            }
        }
        ed.apply()
        return Result.success()
    }

    companion object {
        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }
}
