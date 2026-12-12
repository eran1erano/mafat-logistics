package com.mafat.logistics

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.EmailAuthProvider
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.WriteBatch
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.time.LocalDate

/**
 * All Firestore access. Every change is written in one batch together with an audit record;
 * the security rules (firestore.rules) refuse a change that does not carry its audit record,
 * and refuse any edit or delete of the audit log itself.
 */
object Repo {
    private val db get() = FirebaseFirestore.getInstance()
    private val auth get() = FirebaseAuth.getInstance()
    private const val MAIL = "@mafat-logistics.local"

    fun uid(): String? = auth.currentUser?.uid
    fun emailOf(username: String) = username.trim().lowercase() + MAIL
    fun validUsername(u: String) = Regex("^[a-z0-9._-]{3,32}$").matches(u.trim().lowercase())

    // ---------- session ----------
    suspend fun login(username: String, password: String): User {
        auth.signInWithEmailAndPassword(emailOf(username), password).await()
        val u = me() ?: run { auth.signOut(); throw AppError("החשבון אינו פעיל") }
        if (!u.active) { auth.signOut(); throw AppError("החשבון אינו פעיל") }
        audit(null, "login", "user", u.id, null, null).commit().await()
        return u
    }

    suspend fun logout() {
        runCatching { audit(null, "logout", "user", uid() ?: "", null, null).commit().await() }
        auth.signOut()
    }

    suspend fun me(): User? {
        val id = uid() ?: return null
        val d = db.collection("users").document(id).get().await()
        return if (d.exists()) User.of(d) else null
    }

    suspend fun changeOwnPassword(old: String, new: String) {
        val u = auth.currentUser ?: throw AppError("לא מחובר")
        u.reauthenticate(EmailAuthProvider.getCredential(u.email!!, old)).await()
        u.updatePassword(new).await()
        audit(null, "password.change", "user", u.uid, null, null).commit().await()
    }

    suspend fun setupDone(): Boolean = db.collection("meta").document("setup").get().await().exists()

    /** First run only: creates the first super-admin and the default domains. */
    suspend fun bootstrap(username: String, name: String, password: String) {
        val r = auth.createUserWithEmailAndPassword(emailOf(username), password).await()
        val id = r.user!!.uid
        val b = db.batch()
        b.set(db.collection("users").document(id), userMap(username, name, "superadmin", emptyList()) + mapOf("lastAudit" to newAudit(b, "user.create", "user", id, null, mapOf("username" to username, "role" to "superadmin"))))
        b.set(db.collection("meta").document("setup"), mapOf("by" to id, "at" to FieldValue.serverTimestamp()))
        b.commit().await()
        for (n in listOf("רכב ותחבורה", "מחסנים", "אירועים", "הסעדה")) createDomain(n, null)
    }

    // ---------- reads ----------
    suspend fun domains(): List<Domain> =
        db.collection("domains").get().await().documents.map(Domain::of).sortedBy { it.path.joinToString("/") { p -> p } }

    suspend fun users(): List<User> = db.collection("users").get().await().documents.map(User::of).sortedBy { it.name }

    /** Queries shaped so the rules can check them: by assignee for soldiers, by domain level for managers. */
    suspend fun tasks(me: User, doms: List<Domain>): List<Task> {
        val c = db.collection("tasks")
        val docs = when {
            me.isSuper -> c.get().await().documents
            // managers: their domains, plus staff tasks given to them or by them in other domains
            me.isManager -> scoped(c, me, doms) + c.whereEqualTo("assigneeId", me.id).get().await().documents +
                c.whereEqualTo("creatorId", me.id).whereEqualTo("staffTask", true).get().await().documents
            else -> c.whereEqualTo("assigneeId", me.id).get().await().documents
        }
        return docs.distinctBy { it.id }.map(Task::of).sortedByDescending { it.created }
    }

    /** Checklist ticks, equipment lines, loan record and returns — by the assignee or a manager. */
    suspend fun saveWork(t: Task, checklist: List<Check>, items: List<Item>, loan: Loan?, what: String) {
        val b = db.batch()
        val a = newAudit(b, "task.work", "task", t.id, null, mapOf("what" to what))
        b.update(db.collection("tasks").document(t.id), mapOf(
            "checklist" to checklist.map { it.map() }, "items" to items.map { it.map() }, "loan" to loan?.map(),
            "updated" to FieldValue.serverTimestamp(), "lastAudit" to a,
        ))
        b.commit().await()
    }

    // ---------- templates ----------
    suspend fun templates(): List<Template> = db.collection("templates").get().await().documents.map(Template::of).sortedBy { it.name }

    suspend fun saveTemplate(name: String, title: String, description: String, urgency: String, appr: Boolean, checklist: List<Check>, items: List<Item>) {
        val b = db.batch()
        val ref = db.collection("templates").document()
        val a = newAudit(b, "template.create", "template", ref.id, null, mapOf("name" to name))
        b.set(ref, mapOf(
            "name" to name.trim(), "title" to title.trim(), "description" to description.trim(), "urgency" to urgency, "requiresApproval" to appr,
            "checklist" to checklist.map { it.map() }, "items" to items.map { Item(it.name, it.qty, it.kind).map() }, "createdBy" to uid(), "lastAudit" to a,
        ))
        b.commit().await()
    }

    suspend fun deleteTemplate(t: Template) { db.collection("templates").document(t.id).delete().await() }

    // ---------- recurring ----------
    suspend fun recurring(me: User, doms: List<Domain>): List<Recurring> {
        val c = db.collection("recurring")
        val docs = if (me.isSuper) c.get().await().documents else scoped(c, me, doms)
        return docs.distinctBy { it.id }.map(Recurring::of).sortedBy { it.title }
    }

    suspend fun saveRecurring(r: Recurring?, data: Map<String, Any?>, domain: Domain) {
        val b = db.batch()
        val ref = if (r == null) db.collection("recurring").document() else db.collection("recurring").document(r.id)
        val a = newAudit(b, if (r == null) "recurring.create" else "recurring.update", "recurring", ref.id, null, mapOf("title" to data["title"], "freq" to data["freq"], "active" to data["active"]))
        val base = mapOf("createdBy" to uid(), "lastGen" to r?.lastGen?.toString())
        b.set(ref, base + data + mapOf("domainId" to domain.id, "lastAudit" to a) + pathFields(domain))
        b.commit().await()
    }

    /**
     * Opens the tasks of every active rule for the coming week (planned tasks), once per day.
     * Runs when a manager opens the app. Each task has a fixed id (rule + date), so two managers
     * opening at once cannot create it twice.
     */
    suspend fun generateRecurring(rules: List<Recurring>, doms: List<Domain>, existing: Set<String>): Int {
        val today = L.today()
        val until = today.plusDays(6)
        var made = 0
        for (r in rules.filter { it.active }) {
            val from = maxOf(today, r.lastGen?.plusDays(1) ?: today)
            if (from.isAfter(until)) continue
            val d = doms.find { it.id == r.domainId } ?: continue
            val b = db.batch()
            var day = from
            while (!day.isAfter(until)) {
                val id = "rec_${r.id}_$day"
                if (r.due(day) && id !in existing) {
                    createTask(r.title, r.description, d, r.urgency, r.assigneeId, r.requiresApproval, day, null, b,
                        r.startTime?.let { runCatching { java.time.LocalTime.parse(it) }.getOrNull() }, null, r.vehicleId, false,
                        r.checklist.map { Check(it.t, false) }, recurringId = r.id, fixedId = id)
                    made++
                }
                day = day.plusDays(1)
            }
            val a = newAudit(b, "recurring.generate", "recurring", r.id, r.lastGen?.toString(), until.toString())
            b.update(db.collection("recurring").document(r.id), mapOf("lastGen" to until.toString(), "lastAudit" to a))
            runCatching { b.commit().await() }
        }
        return made
    }

    // ---------- vehicle log ----------
    suspend fun vehicleLog(v: Vehicle): List<VLog> =
        db.collection("vehicles").document(v.id).collection("log").get().await().documents.map(VLog::of).sortedByDescending { it.created }

    suspend fun lastKm(v: Vehicle): Long? =
        db.collection("vehicles").document(v.id).collection("log").whereEqualTo("type", "km").get().await().documents
            .map(VLog::of).maxByOrNull { it.created }?.km

    fun addLog(b: WriteBatch, v: String, type: String, km: Long?, note: String, taskId: String?) {
        val ref = db.collection("vehicles").document(v).collection("log").document()
        val a = newAudit(b, "vehicle.log", "vehicle", v, null, mapOf("type" to type, "km" to km, "note" to note))
        b.set(ref, mapOf(
            "type" to type, "km" to km, "date" to L.today().toString(), "note" to note.take(500), "by" to uid(),
            "created" to FieldValue.serverTimestamp(), "taskId" to taskId, "lastAudit" to a,
        ))
    }

    suspend fun addLog(v: Vehicle, type: String, km: Long?, note: String) {
        val b = db.batch(); addLog(b, v.id, type, km, note, null); b.commit().await()
    }

    suspend fun vehicles(): List<Vehicle> = db.collection("vehicles").get().await().documents.map(Vehicle::of).sortedBy { it.name }

    suspend fun saveVehicle(
        v: Vehicle?, name: String, plate: String, code: String, fuelCode: String, active: Boolean,
        testExpiry: LocalDate? = v?.testExpiry, insuranceExpiry: LocalDate? = v?.insuranceExpiry, serviceKm: Long? = v?.serviceKm,
    ) {
        val b = db.batch()
        val ref = if (v == null) db.collection("vehicles").document() else db.collection("vehicles").document(v.id)
        val data = mapOf("name" to name.trim(), "plate" to plate.trim(), "code" to code.trim(), "fuelCode" to fuelCode.trim(), "active" to active,
            "testExpiry" to testExpiry?.toString(), "insuranceExpiry" to insuranceExpiry?.toString(), "serviceKm" to serviceKm)
        val a = newAudit(b, if (v == null) "vehicle.create" else "vehicle.update", "vehicle", ref.id, v?.let { mapOf("name" to it.name, "plate" to it.plate, "active" to it.active) }, data)
        b.set(ref, data + mapOf("lastAudit" to a))
        b.commit().await()
    }

    suspend fun files(t: Task): List<TaskFile> =
        db.collection("tasks").document(t.id).collection("files").get().await().documents.map(TaskFile::of).sortedBy { it.created }

    /** Adds a compressed photo to a task, with the uploader's "unclassified" declaration. */
    suspend fun addFile(t: Task, name: String, dataUrl: String) {
        val b = db.batch()
        val ref = db.collection("tasks").document(t.id).collection("files").document()
        val a = newAudit(b, "task.file", "task", t.id, null, mapOf("file" to name, "declared_unclassified" to true))
        b.set(ref, mapOf(
            "name" to name.take(200), "mime" to "image/jpeg", "data" to dataUrl, "by" to uid(),
            "created" to FieldValue.serverTimestamp(), "declared" to true, "lastAudit" to a,
        ))
        b.commit().await()
    }

    suspend fun setPhoto(u: User, dataUrl: String?) {
        val b = db.batch()
        val a = newAudit(b, "user.photo", "user", u.id, null, mapOf("photo" to if (dataUrl == null) "removed" else "set", "declared_unclassified" to true))
        b.update(db.collection("users").document(u.id), mapOf("photo" to dataUrl, "lastAudit" to a))
        b.commit().await()
    }

    /** Removes a user from the app: blocked for good, open tasks left without an assignee. History stays. */
    suspend fun deleteUser(u: User, openTasks: List<Task>) {
        val b = db.batch()
        for (t in openTasks.take(400)) {
            val a = newAudit(b, "task.update", "task", t.id, mapOf("assignee_id" to u.id), mapOf("assignee_id" to null, "reason" to "user deleted"))
            b.update(db.collection("tasks").document(t.id), mapOf("assigneeId" to null, "updated" to FieldValue.serverTimestamp(), "lastAudit" to a))
        }
        val a = newAudit(b, "user.delete", "user", u.id, mapOf("name" to u.name, "role" to u.role), mapOf("deleted" to true))
        b.update(db.collection("users").document(u.id), mapOf("active" to false, "deleted" to true, "lastAudit" to a))
        b.commit().await()
    }

    /**
     * Finishing a vehicle task: the fuel report is saved with the status. "Low fuel" opens,
     * in the same batch, a refuel task for the next day on the same vehicle and driver.
     */
    suspend fun finishVehicle(t: Task, to: String, fuel: String, vehicle: Vehicle?, km: Long? = null) {
        val b = db.batch()
        if (km != null && t.vehicleId != null) addLog(b, t.vehicleId, "km", km, "בסיום משימה: " + t.title, t.id)
        val a = newAudit(b, "task.status", "task", t.id, t.status, mapOf("to" to to, "fuel" to fuel))
        b.update(db.collection("tasks").document(t.id), mapOf(
            "status" to to, "fuel" to fuel, "updated" to FieldValue.serverTimestamp(), "lastAudit" to a,
        ))
        if (fuel == "low") {
            val ref = db.collection("tasks").document("fuel_" + t.id)
            val driver = t.assigneeId ?: uid()
            val tomorrow = L.today().plusDays(1).toString()
            val a2 = newAudit(b, "task.create", "task", ref.id, null, mapOf("auto" to "fuel", "for" to t.id))
            b.set(ref, mapOf(
                "title" to "השלמת דלק" + (vehicle?.let { " – " + it.label } ?: ""),
                "description" to "נפתחה אוטומטית: בסיום המשימה \"" + t.title + "\" דווח שחסר דלק.",
                "domainId" to t.domainId, "urgency" to "high", "status" to "new", "requiresApproval" to false,
                "creatorId" to uid(), "assigneeId" to driver, "startDate" to tomorrow, "startTime" to null, "deadline" to null,
                "vehicleId" to t.vehicleId, "staffTask" to false, "fuelFor" to t.id, "note" to "", "intakeId" to null,
                "created" to FieldValue.serverTimestamp(), "updated" to FieldValue.serverTimestamp(), "lastAudit" to a2,
                "p0" to null, "p1" to null, "p2" to null, "p3" to null,
            ) + taskPath(t))
        }
        b.commit().await()
    }
    private fun taskPath(t: Task): Map<String, Any?> = mapOf("p0" to t.p[0], "p1" to t.p[1], "p2" to t.p[2], "p3" to t.p[3])

    /** Moves an unfinished task to another day (with a reason), keeping the same task. The deadline moves with it. */
    suspend fun postpone(t: Task, day: LocalDate, reason: String) {
        val shift = java.time.temporal.ChronoUnit.DAYS.between(t.startDate ?: L.today(), day)
        val ch = mutableMapOf<String, Any?>("startDate" to day.toString(), "note" to reason)
        t.deadline?.let { ch["deadline"] = L.dlStr(it.plusDays(shift)) }
        editTask(t, ch)
    }

    suspend fun intake(me: User, doms: List<Domain>): List<Intake> {
        val c = db.collection("intake")
        val docs = when {
            me.isSuper -> c.get().await().documents
            me.isManager -> scoped(c, me, doms)
            else -> emptyList()
        }
        return docs.distinctBy { it.id }.map(Intake::of).sortedByDescending { it.created }
    }

    private suspend fun scoped(c: com.google.firebase.firestore.CollectionReference, me: User, doms: List<Domain>) =
        me.domainIds.mapNotNull { id -> doms.find { it.id == id } }.flatMap { d ->
            c.whereEqualTo("p${d.level - 1}", d.id).get().await().documents
        }

    suspend fun auditLog(): List<AuditRow> =
        db.collection("audit").orderBy("ts", Query.Direction.DESCENDING).limit(300).get().await().documents.map(AuditRow::of)

    suspend fun taskHistory(taskId: String): List<AuditRow> =
        db.collection("audit").whereEqualTo("entity", "task").whereEqualTo("entityId", taskId).get().await()
            .documents.map(AuditRow::of).sortedBy { it.ts }

    // ---------- tasks ----------
    fun pathFields(d: Domain): Map<String, Any?> = (0..3).associate { "p$it" to d.path.getOrNull(it) }

    suspend fun createTask(
        title: String, description: String, domain: Domain, urgency: String, assigneeId: String?,
        requiresApproval: Boolean, startDate: LocalDate?, intakeId: String? = null, batch: WriteBatch? = null,
        startTime: java.time.LocalTime? = null, deadline: java.time.LocalDateTime? = null,
        vehicleId: String? = null, staffTask: Boolean = false,
        checklist: List<Check> = emptyList(), items: List<Item> = emptyList(), loan: Loan? = null,
        recurringId: String? = null, fixedId: String? = null,
    ): String {
        // an hour without a date means "today at that hour"
        val sd = startDate ?: if (startTime != null) L.today() else null
        val b = batch ?: db.batch()
        val ref = if (fixedId != null) db.collection("tasks").document(fixedId) else db.collection("tasks").document()
        val a = newAudit(b, "task.create", "task", ref.id, null, mapOf("title" to title, "domain_id" to domain.id, "urgency" to urgency, "assignee_id" to assigneeId, "date" to sd?.toString(), "time" to L.timeStr(startTime), "deadline" to L.dlStr(deadline)))
        b.set(ref, mapOf(
            "title" to title.trim(), "description" to description.trim(), "domainId" to domain.id, "urgency" to urgency,
            "status" to "new", "requiresApproval" to requiresApproval, "creatorId" to uid(), "assigneeId" to assigneeId,
            "startDate" to sd?.toString(), "startTime" to L.timeStr(startTime), "deadline" to L.dlStr(deadline),
            "vehicleId" to vehicleId, "staffTask" to staffTask, "note" to "",
            "checklist" to checklist.map { it.map() }, "items" to items.map { it.map() }, "loan" to loan?.map(), "recurringId" to recurringId, "intakeId" to intakeId,
            "created" to FieldValue.serverTimestamp(), "updated" to FieldValue.serverTimestamp(), "lastAudit" to a,
        ) + pathFields(domain))
        if (batch == null) b.commit().await()
        return ref.id
    }

    suspend fun moveTask(t: Task, to: String, note: String) {
        val b = db.batch()
        val a = newAudit(b, "task.status", "task", t.id, t.status, mapOf("to" to to, "note" to note))
        b.update(db.collection("tasks").document(t.id), mapOf(
            "status" to to, "note" to note.ifBlank { t.note }, "updated" to FieldValue.serverTimestamp(), "lastAudit" to a,
        ))
        b.commit().await()
    }

    /** Manager edit of an open task: date, assignee, urgency, approval flag, title. */
    suspend fun editTask(t: Task, changes: Map<String, Any?>) {
        val b = db.batch()
        val before = mapOf("date" to t.startDate?.toString(), "time" to L.timeStr(t.startTime), "deadline" to L.dlStr(t.deadline),
            "assignee_id" to t.assigneeId, "urgency" to t.urgency, "title" to t.title)
        val a = newAudit(b, "task.update", "task", t.id, before, changes)
        b.update(db.collection("tasks").document(t.id), changes + mapOf("updated" to FieldValue.serverTimestamp(), "lastAudit" to a))
        b.commit().await()
    }

    // ---------- intake ----------
    suspend fun createIntake(title: String, details: String, source: String, domain: Domain) {
        val b = db.batch()
        val ref = db.collection("intake").document()
        val a = newAudit(b, "intake.create", "intake", ref.id, null, mapOf("title" to title, "source" to source))
        b.set(ref, mapOf(
            "title" to title.trim(), "details" to details.trim(), "source" to source.trim(), "domainId" to domain.id,
            "status" to "new", "createdBy" to uid(), "created" to FieldValue.serverTimestamp(),
            "decisionNote" to "", "taskId" to null, "lastAudit" to a,
        ) + pathFields(domain))
        b.commit().await()
    }

    suspend fun approveIntake(
        i: Intake, domain: Domain, urgency: String, assigneeId: String?, startDate: LocalDate?,
        startTime: java.time.LocalTime? = null, deadline: java.time.LocalDateTime? = null, vehicleId: String? = null,
    ) {
        val b = db.batch()
        val tid = createTask(i.title, i.details, domain, urgency, assigneeId, false, startDate, i.id, b, startTime, deadline, vehicleId)
        val a = newAudit(b, "intake.approve", "intake", i.id, null, mapOf("task_id" to tid))
        b.update(db.collection("intake").document(i.id), mapOf("status" to "approved", "taskId" to tid, "lastAudit" to a))
        b.commit().await()
    }

    suspend fun rejectIntake(i: Intake, note: String) {
        val b = db.batch()
        val a = newAudit(b, "intake.reject", "intake", i.id, null, mapOf("note" to note))
        b.update(db.collection("intake").document(i.id), mapOf("status" to "rejected", "decisionNote" to note, "lastAudit" to a))
        b.commit().await()
    }

    // ---------- users ----------
    private fun userMap(username: String, name: String, role: String, domainIds: List<String>) = mapOf(
        "username" to username.trim().lowercase(), "name" to name.trim(), "role" to role, "active" to true,
        "domainIds" to domainIds, "created" to FieldValue.serverTimestamp(),
    )

    /**
     * The sign-in account is created through a second, separate Firebase instance,
     * so the super-admin stays signed in while creating someone else.
     */
    suspend fun createUser(ctx: Context, username: String, name: String, password: String, role: String, domainIds: List<String>) {
        val main = FirebaseApp.getInstance()
        val second = FirebaseApp.getApps(ctx).find { it.name == "creator" }
            ?: FirebaseApp.initializeApp(ctx, main.options, "creator")
        val a2 = FirebaseAuth.getInstance(second)
        val id = a2.createUserWithEmailAndPassword(emailOf(username), password).await().user!!.uid
        a2.signOut()
        val b = db.batch()
        val a = newAudit(b, "user.create", "user", id, null, mapOf("username" to username, "role" to role, "domains" to domainIds))
        b.set(db.collection("users").document(id), userMap(username, name, role, domainIds) + mapOf("lastAudit" to a))
        b.commit().await()
    }

    /**
     * "Replace account" for a forgotten password: new sign-in account with a temporary password,
     * same name/role/domains, open tasks moved to it, old account deactivated. Nothing is deleted.
     */
    suspend fun replaceAccount(ctx: Context, old: User, newUsername: String, tempPassword: String, openTasks: List<Task>) {
        createUser(ctx, newUsername, old.name, tempPassword, old.role, old.domainIds)
        val newId = db.collection("users").whereEqualTo("username", newUsername.trim().lowercase()).get().await()
            .documents.firstOrNull()?.id ?: throw AppError("החשבון החדש לא נמצא")
        val b = db.batch()
        for (t in openTasks) {
            val a = newAudit(b, "task.update", "task", t.id, mapOf("assignee_id" to old.id), mapOf("assignee_id" to newId, "reason" to "account replaced"))
            b.update(db.collection("tasks").document(t.id), mapOf("assigneeId" to newId, "updated" to FieldValue.serverTimestamp(), "lastAudit" to a))
        }
        val a = newAudit(b, "user.replace", "user", old.id, mapOf("active" to true), mapOf("active" to false, "replaced_by" to newId))
        b.update(db.collection("users").document(old.id), mapOf("active" to false, "lastAudit" to a))
        b.commit().await()
    }

    suspend fun updateUser(u: User, changes: Map<String, Any?>) {
        val b = db.batch()
        val a = newAudit(b, "user.update", "user", u.id, mapOf("role" to u.role, "active" to u.active, "domains" to u.domainIds), changes)
        b.update(db.collection("users").document(u.id), changes + mapOf("lastAudit" to a))
        b.commit().await()
    }

    // ---------- domains ----------
    suspend fun createDomain(name: String, parent: Domain?) {
        if (parent != null && parent.level >= 4) throw AppError("אפשר עד 4 רמות של תחומים")
        val b = db.batch()
        val ref = db.collection("domains").document()
        val a = newAudit(b, "domain.create", "domain", ref.id, null, mapOf("name" to name, "parent_id" to parent?.id))
        b.set(ref, mapOf(
            "name" to name.trim(), "parentId" to parent?.id, "path" to (parent?.path ?: emptyList()) + ref.id,
            "hidden" to false, "lastAudit" to a,
        ))
        b.commit().await()
    }

    suspend fun updateDomain(d: Domain, changes: Map<String, Any?>) {
        val b = db.batch()
        val a = newAudit(b, "domain.update", "domain", d.id, mapOf("name" to d.name, "hidden" to d.hidden), changes)
        b.update(db.collection("domains").document(d.id), changes + mapOf("lastAudit" to a))
        b.commit().await()
    }

    // ---------- audit ----------
    private fun json(x: Any?): String? = when (x) {
        null -> null
        is Map<*, *> -> JSONObject(x.mapKeys { it.key.toString() }).toString()
        else -> x.toString()
    }

    /** Adds an audit record to the batch and returns its id. */
    private fun newAudit(b: WriteBatch, action: String, entity: String, entityId: String, before: Any?, after: Any?): String {
        val ref = db.collection("audit").document()
        b.set(ref, mapOf(
            "ts" to FieldValue.serverTimestamp(), "uid" to uid(), "action" to action, "entity" to entity,
            "entityId" to entityId, "before" to json(before), "after" to json(after), "result" to "ok",
        ))
        return ref.id
    }

    private fun audit(b: WriteBatch?, action: String, entity: String, entityId: String, before: Any?, after: Any?): WriteBatch {
        val batch = b ?: db.batch()
        newAudit(batch, action, entity, entityId, before, after)
        return batch
    }
}

class AppError(msg: String) : Exception(msg)

/** Turns Firebase errors into short Hebrew messages. */
fun heb(e: Throwable): String {
    val m = e.message.orEmpty()
    return when {
        e is AppError -> m
        "PERMISSION_DENIED" in m -> "אין הרשאה לפעולה"
        "INVALID_LOGIN_CREDENTIALS" in m || "password is invalid" in m || "no user record" in m || "credential" in m.lowercase() -> "שם משתמש או סיסמה שגויים"
        "TOO_MANY_ATTEMPTS" in m || "blocked all requests" in m || "too many" in m.lowercase() -> "יותר מדי ניסיונות. החשבון ננעל זמנית, נסה שוב בעוד כמה דקות"
        "already in use" in m -> "שם המשתמש כבר קיים"
        "WEAK_PASSWORD" in m || "at least 6" in m -> "הסיסמה חלשה מדי"
        "network" in m.lowercase() || "UNAVAILABLE" in m -> "אין חיבור לרשת"
        else -> "שגיאה: $m"
    }
}
