package app.sunless.mobile.orbit

import app.sunless.mobile.data.Store
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import java.io.File

private const val VAULT_KEY_ORBIT_POOL = "orbit:account_pool_v2"
private const val VAULT_KEY_ORBIT_PREFS = "orbit:prefs_v1"

private val DEFAULT_PERSONA = OrbitPersona(
    id = "default",
    name = "Traveler",
    avatar = "",
    pronouns = "they/them",
    description = "",
    isDefault = true,
    updatedAt = 0L,
)

class OrbitStore {
    private val lock = Any()
    private val rootDir: File get() = File(Store.dataDir, "orbit").apply { mkdirs() }
    private val accountsRootDir: File get() = File(rootDir, "accounts").apply { mkdirs() }

    private var activeAccountId: String? = null
    private val cards = LinkedHashMap<String, OrbitCard>()
    private val creators = LinkedHashMap<String, OrbitCreator>()
    private var savedIds = ArrayList<String>()
    private var myCharIds = ArrayList<String>()
    private var recentIds = ArrayList<String>()
    private var followingIds = ArrayList<String>()
    private var personas = ArrayList<OrbitPersona>()
    private var personaGroups = ArrayList<OrbitPersonaGroup>()
    private var libraryFolders = ArrayList<OrbitLibraryFolder>()
    private var activePersonaId: String = "default"
    private val sessions = LinkedHashMap<String, OrbitChatSession>()
    private val messagesCache = HashMap<String, List<OrbitChatMessage>>()

    init {
        loadGlobalCaches()
    }

    private fun sanitizeAccountId(userId: String): String =
        userId.trim().replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "guest" }

    private fun accountDir(): File {
        val id = sanitizeAccountId(activeAccountId ?: "guest")
        return File(accountsRootDir, id).apply { mkdirs() }
    }

    private fun sessionsDir(): File = File(accountDir(), "sessions").apply { mkdirs() }

    private fun writeTextAtomic(file: File, text: String) {
        runCatching {
            file.parentFile?.mkdirs()
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(text)
            if (!tmp.renameTo(file)) {
                file.writeText(text)
                tmp.delete()
            }
        }
    }

    private fun loadGlobalCaches() = synchronized(lock) {
        val cardsFile = File(rootDir, "cards.json")
        if (cardsFile.exists()) {
            runCatching {
                val map = orbitJson.decodeFromString(
                    MapSerializer(String.serializer(), OrbitCard.serializer()),
                    cardsFile.readText(),
                )
                cards.putAll(map)
            }
        }
        val creatorsFile = File(rootDir, "creators.json")
        if (creatorsFile.exists()) {
            runCatching {
                val map = orbitJson.decodeFromString(
                    MapSerializer(String.serializer(), OrbitCreator.serializer()),
                    creatorsFile.readText(),
                )
                creators.putAll(map)
            }
        }
        loadAccountStateLocked()
    }

    private fun loadAccountStateLocked() {
        savedIds.clear()
        myCharIds.clear()
        recentIds.clear()
        followingIds.clear()
        personas.clear()
        personaGroups.clear()
        libraryFolders.clear()
        sessions.clear()
        messagesCache.clear()

        val dir = accountDir()
        runCatching {
            val f = File(dir, "saved.json")
            if (f.exists()) savedIds.addAll(orbitJson.decodeFromString(ListSerializer(String.serializer()), f.readText()))
        }
        runCatching {
            val f = File(dir, "mychars.json")
            if (f.exists()) myCharIds.addAll(orbitJson.decodeFromString(ListSerializer(String.serializer()), f.readText()))
        }
        runCatching {
            val f = File(dir, "recent.json")
            if (f.exists()) recentIds.addAll(orbitJson.decodeFromString(ListSerializer(String.serializer()), f.readText()))
        }
        runCatching {
            val f = File(dir, "following.json")
            if (f.exists()) followingIds.addAll(orbitJson.decodeFromString(ListSerializer(String.serializer()), f.readText()))
        }
        runCatching {
            val f = File(dir, "personas.json")
            if (f.exists()) personas.addAll(orbitJson.decodeFromString(ListSerializer(OrbitPersona.serializer()), f.readText()))
        }
        runCatching {
            val f = File(dir, "persona_groups.json")
            if (f.exists()) personaGroups.addAll(orbitJson.decodeFromString(ListSerializer(OrbitPersonaGroup.serializer()), f.readText()))
        }
        runCatching {
            val f = File(dir, "library_folders.json")
            if (f.exists()) libraryFolders.addAll(orbitJson.decodeFromString(ListSerializer(OrbitLibraryFolder.serializer()), f.readText()))
        }
        if (personas.isEmpty()) {
            personas.add(DEFAULT_PERSONA.copy(updatedAt = System.currentTimeMillis()))
        }
        activePersonaId = personas.firstOrNull { it.isDefault }?.id ?: personas.first().id

        runCatching {
            val f = File(dir, "sessions.json")
            if (f.exists()) {
                val list = orbitJson.decodeFromString(ListSerializer(OrbitChatSession.serializer()), f.readText())
                list.forEach { sessions[it.id] = it }
            }
        }
    }

    fun setActiveAccount(userId: String?) = synchronized(lock) {
        if (activeAccountId == userId && personas.isNotEmpty()) return
        activeAccountId = userId
        loadAccountStateLocked()
    }

    fun readAccountPool(): OrbitAccountPool {
        val raw = Store.vault.get(VAULT_KEY_ORBIT_POOL)
        if (raw.isBlank()) return OrbitAccountPool()
        return runCatching { orbitJson.decodeFromString(OrbitAccountPool.serializer(), raw) }
            .getOrDefault(OrbitAccountPool())
    }

    fun writeAccountPool(pool: OrbitAccountPool) {
        val raw = orbitJson.encodeToString(OrbitAccountPool.serializer(), pool)
        Store.vault.set(VAULT_KEY_ORBIT_POOL, raw)
    }

    fun readPrefs(): OrbitPrefs {
        val raw = Store.vault.get(VAULT_KEY_ORBIT_PREFS)
        if (raw.isBlank()) return OrbitPrefs()
        return runCatching { orbitJson.decodeFromString(OrbitPrefs.serializer(), raw) }
            .getOrDefault(OrbitPrefs())
    }

    fun writePrefs(prefs: OrbitPrefs) {
        val raw = orbitJson.encodeToString(OrbitPrefs.serializer(), prefs)
        Store.vault.set(VAULT_KEY_ORBIT_PREFS, raw)
    }

    // ---- Cards & Creators ----

    fun upsertCard(card: OrbitCard): OrbitCard = synchronized(lock) {
        val prev = cards[card.id]
        val merged = if (prev != null) {
            card.copy(
                avatar = card.avatar.ifBlank { prev.avatar },
                description = card.description.ifBlank { prev.description },
                personality = card.personality.ifBlank { prev.personality },
                scenario = card.scenario.ifBlank { prev.scenario },
                firstMessage = card.firstMessage.ifBlank { prev.firstMessage },
                exampleDialogs = card.exampleDialogs.ifBlank { prev.exampleDialogs },
                creatorId = card.creatorId.ifBlank { prev.creatorId },
                creatorName = card.creatorName.ifBlank { prev.creatorName },
                creatorAvatar = card.creatorAvatar.ifBlank { prev.creatorAvatar },
                tags = card.tags.ifEmpty { prev.tags },
                greetings = card.greetings.ifEmpty { prev.greetings },
                tokens = if (card.tokens > 0) card.tokens else prev.tokens,
                chats = if (card.chats > 0) card.chats else prev.chats,
                messages = if (card.messages > 0) card.messages else prev.messages,
                totalTokens = if (card.totalTokens > 0) card.totalTokens else prev.totalTokens,
                totalChats = if (card.totalChats > 0) card.totalChats else prev.totalChats,
                totalMessages = if (card.totalMessages > 0) card.totalMessages else prev.totalMessages,
                definitionVisible = card.definitionVisible || prev.definitionVisible,
            )
        } else {
            card
        }
        cards[merged.id] = merged
        if (cards.size > 3000) {
            val keep = savedIds.toSet() + myCharIds.toSet() + recentIds.toSet()
            val iter = cards.entries.iterator()
            while (cards.size > 2500 && iter.hasNext()) {
                val e = iter.next()
                if (e.key !in keep) iter.remove()
            }
        }
        persistCardsLocked()
        merged
    }

    fun upsertCards(list: List<OrbitCard>) = synchronized(lock) {
        for (c in list) {
            val prev = cards[c.id]
            cards[c.id] = if (prev != null) {
                c.copy(
                    avatar = c.avatar.ifBlank { prev.avatar },
                    description = c.description.ifBlank { prev.description },
                    personality = c.personality.ifBlank { prev.personality },
                    scenario = c.scenario.ifBlank { prev.scenario },
                    firstMessage = c.firstMessage.ifBlank { prev.firstMessage },
                    exampleDialogs = c.exampleDialogs.ifBlank { prev.exampleDialogs },
                    creatorId = c.creatorId.ifBlank { prev.creatorId },
                    creatorName = c.creatorName.ifBlank { prev.creatorName },
                    creatorAvatar = c.creatorAvatar.ifBlank { prev.creatorAvatar },
                    tags = c.tags.ifEmpty { prev.tags },
                    greetings = c.greetings.ifEmpty { prev.greetings },
                    tokens = if (c.tokens > 0) c.tokens else prev.tokens,
                    chats = if (c.chats > 0) c.chats else prev.chats,
                    messages = if (c.messages > 0) c.messages else prev.messages,
                    totalTokens = if (c.totalTokens > 0) c.totalTokens else prev.totalTokens,
                    totalChats = if (c.totalChats > 0) c.totalChats else prev.totalChats,
                    totalMessages = if (c.totalMessages > 0) c.totalMessages else prev.totalMessages,
                    definitionVisible = c.definitionVisible || prev.definitionVisible,
                )
            } else c
        }
        persistCardsLocked()
    }

    fun getCard(id: String): OrbitCard? = synchronized(lock) { cards[id] }

    fun getAllCardsCount(): Int = synchronized(lock) { cards.size }

    fun getAllCreatorsCount(): Int = synchronized(lock) { creators.size }

    fun markRecent(botId: String) = synchronized(lock) {
        recentIds.remove(botId)
        recentIds.add(0, botId)
        if (recentIds.size > 80) recentIds.subList(80, recentIds.size).clear()
        writeTextAtomic(File(accountDir(), "recent.json"), orbitJson.encodeToString(ListSerializer(String.serializer()), recentIds))
    }

    fun getRecentCards(): List<OrbitCard> = synchronized(lock) {
        recentIds.mapNotNull { cards[it] }
    }

    fun upsertCreator(creator: OrbitCreator): OrbitCreator = synchronized(lock) {
        val prev = creators[creator.id]
        val merged = if (prev != null) {
            val keepAuthenticPrev = prev.followers > 0 && creator.followers == 0
            creator.copy(
                name = creator.name.ifBlank { prev.name },
                username = creator.username.ifBlank { prev.username },
                avatar = creator.avatar.ifBlank { prev.avatar },
                banner = creator.banner.ifBlank { prev.banner },
                bio = if (keepAuthenticPrev && prev.bio.isNotBlank()) prev.bio else creator.bio.ifBlank { prev.bio },
                followers = if (creator.followers > 0) creator.followers else prev.followers,
                totalBots = if (creator.totalBots > 0) creator.totalBots else prev.totalBots,
                isVerified = creator.isVerified || prev.isVerified,
            )
        } else creator
        creators[merged.id] = merged
        persistCreatorsLocked()
        merged
    }

    fun getCreator(id: String): OrbitCreator? = synchronized(lock) { creators[id] }

    private fun persistCardsLocked() {
        writeTextAtomic(
            File(rootDir, "cards.json"),
            orbitJson.encodeToString(MapSerializer(String.serializer(), OrbitCard.serializer()), cards),
        )
    }

    private fun persistCreatorsLocked() {
        writeTextAtomic(
            File(rootDir, "creators.json"),
            orbitJson.encodeToString(MapSerializer(String.serializer(), OrbitCreator.serializer()), creators),
        )
    }

    // ---- Saved & Following ----

    fun getSavedIds(): List<String> = synchronized(lock) { savedIds.toList() }

    fun getSavedCards(): List<OrbitCard> = synchronized(lock) {
        savedIds.mapNotNull { cards[it] }
    }

    fun getMyCharCards(): List<OrbitCard> = synchronized(lock) {
        myCharIds.mapNotNull { cards[it] }
    }

    fun setMyCharIds(ids: List<String>) = synchronized(lock) {
        myCharIds = ArrayList(ids.distinct())
        writeTextAtomic(File(accountDir(), "mychars.json"), orbitJson.encodeToString(ListSerializer(String.serializer()), myCharIds))
    }

    fun searchLocalCards(q: String, tag: String, limit: Int = 24): List<OrbitCard> = synchronized(lock) {
        val qLow = q.trim().lowercase()
        val tagLow = tag.trim().lowercase()
        cards.values.filter { c ->
            val okQ = qLow.isEmpty() || c.name.lowercase().contains(qLow) ||
                c.creatorName.lowercase().contains(qLow) || c.description.lowercase().contains(qLow)
            val okT = tagLow.isEmpty() || tagLow == "all" || c.tags.any { it.lowercase() == tagLow }
            okQ && okT
        }.sortedByDescending { it.totalChats }.take(limit)
    }

    fun setSavedIds(ids: List<String>) = synchronized(lock) {
        savedIds = ArrayList(ids.distinct())
        writeTextAtomic(File(accountDir(), "saved.json"), orbitJson.encodeToString(ListSerializer(String.serializer()), savedIds))
    }

    fun addSavedId(id: String) = synchronized(lock) {
        if (id !in savedIds) {
            savedIds.add(0, id)
            writeTextAtomic(File(accountDir(), "saved.json"), orbitJson.encodeToString(ListSerializer(String.serializer()), savedIds))
        }
    }

    fun removeSavedId(id: String) = synchronized(lock) {
        if (savedIds.remove(id)) {
            writeTextAtomic(File(accountDir(), "saved.json"), orbitJson.encodeToString(ListSerializer(String.serializer()), savedIds))
        }
    }

    fun getFollowingIds(): List<String> = synchronized(lock) { followingIds.toList() }

    fun getFollowedCreators(): List<OrbitCreator> = synchronized(lock) {
        followingIds.mapNotNull { id -> creators[id] ?: OrbitCreator(id = id, name = id.take(8)) }
    }

    fun setFollowingIds(ids: List<String>) = synchronized(lock) {
        followingIds = ArrayList(ids.distinct())
        writeTextAtomic(File(accountDir(), "following.json"), orbitJson.encodeToString(ListSerializer(String.serializer()), followingIds))
    }

    fun addFollowingId(id: String) = synchronized(lock) {
        if (id !in followingIds) {
            followingIds.add(0, id)
            writeTextAtomic(File(accountDir(), "following.json"), orbitJson.encodeToString(ListSerializer(String.serializer()), followingIds))
        }
    }

    fun removeFollowingId(id: String) = synchronized(lock) {
        if (followingIds.remove(id)) {
            writeTextAtomic(File(accountDir(), "following.json"), orbitJson.encodeToString(ListSerializer(String.serializer()), followingIds))
        }
    }

    // ---- Personas ----

    fun getPersonas(): List<OrbitPersona> = synchronized(lock) { personas.toList() }

    fun getPersonaGroups(): List<OrbitPersonaGroup> = synchronized(lock) { personaGroups.toList() }

    fun upsertPersonaGroup(group: OrbitPersonaGroup) = synchronized(lock) {
        val idx = personaGroups.indexOfFirst { it.id == group.id }
        if (idx >= 0) personaGroups[idx] = group else personaGroups.add(group)
        writeTextAtomic(
            File(accountDir(), "persona_groups.json"),
            orbitJson.encodeToString(ListSerializer(OrbitPersonaGroup.serializer()), personaGroups),
        )
    }

    fun removePersonaGroup(groupId: String) = synchronized(lock) {
        personaGroups.removeAll { it.id == groupId }
        for (i in personas.indices) {
            if (personas[i].groupId == groupId) {
                personas[i] = personas[i].copy(groupId = null)
            }
        }
        writeTextAtomic(
            File(accountDir(), "persona_groups.json"),
            orbitJson.encodeToString(ListSerializer(OrbitPersonaGroup.serializer()), personaGroups),
        )
        writeTextAtomic(
            File(accountDir(), "personas.json"),
            orbitJson.encodeToString(ListSerializer(OrbitPersona.serializer()), personas),
        )
    }

    // ---- Library Folders ----

    fun listLibraryFolders(): List<OrbitLibraryFolder> = synchronized(lock) { libraryFolders.toList() }

    private fun persistLibraryFoldersLocked() {
        writeTextAtomic(
            File(accountDir(), "library_folders.json"),
            orbitJson.encodeToString(ListSerializer(OrbitLibraryFolder.serializer()), libraryFolders),
        )
    }

    fun createLibraryFolder(name: String): OrbitLibraryFolder = synchronized(lock) {
        val now = System.currentTimeMillis()
        val folder = OrbitLibraryFolder(
            id = "lf_${java.util.UUID.randomUUID().toString().take(10)}",
            name = name.trim().ifBlank { "New folder" }.take(64),
            botIds = emptyList(),
            createdAt = now,
            updatedAt = now,
        )
        libraryFolders.add(folder)
        persistLibraryFoldersLocked()
        folder
    }

    fun renameLibraryFolder(folderId: String, name: String): List<OrbitLibraryFolder> = synchronized(lock) {
        val clean = name.trim().take(64)
        if (clean.isNotEmpty()) {
            val idx = libraryFolders.indexOfFirst { it.id == folderId }
            if (idx >= 0) {
                libraryFolders[idx] = libraryFolders[idx].copy(name = clean, updatedAt = System.currentTimeMillis())
                persistLibraryFoldersLocked()
            }
        }
        libraryFolders.toList()
    }

    fun deleteLibraryFolder(folderId: String): List<OrbitLibraryFolder> = synchronized(lock) {
        if (libraryFolders.removeAll { it.id == folderId }) {
            persistLibraryFoldersLocked()
        }
        libraryFolders.toList()
    }

    fun toggleBotInLibraryFolder(folderId: String, botId: String): List<OrbitLibraryFolder> = synchronized(lock) {
        val idx = libraryFolders.indexOfFirst { it.id == folderId }
        if (idx >= 0 && botId.isNotBlank()) {
            val cur = libraryFolders[idx]
            val nextIds = if (botId in cur.botIds) cur.botIds.filterNot { it == botId } else cur.botIds + botId
            libraryFolders[idx] = cur.copy(botIds = nextIds, updatedAt = System.currentTimeMillis())
            persistLibraryFoldersLocked()
        }
        libraryFolders.toList()
    }

    fun replaceSyncedPersonas(synced: List<OrbitPersona>, groups: List<OrbitPersonaGroup>) = synchronized(lock) {
        personaGroups.clear()
        personaGroups.addAll(groups)
        writeTextAtomic(
            File(accountDir(), "persona_groups.json"),
            orbitJson.encodeToString(ListSerializer(OrbitPersonaGroup.serializer()), personaGroups),
        )
        if (synced.isNotEmpty()) {
            personas.clear()
            personas.addAll(synced)
            activePersonaId = personas.firstOrNull { it.isDefault }?.id ?: personas.first().id
            writeTextAtomic(
                File(accountDir(), "personas.json"),
                orbitJson.encodeToString(ListSerializer(OrbitPersona.serializer()), personas),
            )
        }
    }

    fun getActivePersona(): OrbitPersona = synchronized(lock) {
        personas.firstOrNull { it.id == activePersonaId } ?: personas.firstOrNull() ?: DEFAULT_PERSONA
    }

    fun upsertPersona(persona: OrbitPersona) = synchronized(lock) {
        if (persona.isDefault) {
            for (i in personas.indices) {
                personas[i] = personas[i].copy(isDefault = false)
            }
            activePersonaId = persona.id
        }
        val idx = personas.indexOfFirst { it.id == persona.id }
        val updated = persona.copy(updatedAt = System.currentTimeMillis())
        if (idx >= 0) personas[idx] = updated else personas.add(updated)
        writeTextAtomic(File(accountDir(), "personas.json"), orbitJson.encodeToString(ListSerializer(OrbitPersona.serializer()), personas))
    }

    fun deletePersona(id: String) = synchronized(lock) {
        if (personas.size <= 1) return
        personas.removeAll { it.id == id }
        if (activePersonaId == id) {
            activePersonaId = personas.first().id
            personas[0] = personas[0].copy(isDefault = true)
        }
        writeTextAtomic(File(accountDir(), "personas.json"), orbitJson.encodeToString(ListSerializer(OrbitPersona.serializer()), personas))
    }

    fun setDefaultPersona(id: String) = synchronized(lock) {
        if (personas.none { it.id == id }) return
        activePersonaId = id
        for (i in personas.indices) {
            personas[i] = personas[i].copy(isDefault = personas[i].id == id)
        }
        writeTextAtomic(File(accountDir(), "personas.json"), orbitJson.encodeToString(ListSerializer(OrbitPersona.serializer()), personas))
    }

    // ---- Sessions & Messages ----

    fun getSessions(): List<OrbitChatSession> = synchronized(lock) {
        sessions.values.sortedByDescending { it.updatedAt }
    }

    fun getSession(sessionId: String): OrbitChatSession? = synchronized(lock) { sessions[sessionId] }

    fun findSessionForBot(botId: String): OrbitChatSession? = synchronized(lock) {
        sessions.values.filter { it.botId == botId }.maxByOrNull { it.updatedAt }
    }

    fun upsertSession(session: OrbitChatSession) = synchronized(lock) {
        sessions[session.id] = session
        persistSessionsLocked()
    }

    fun replaceSyncedSessions(synced: List<OrbitChatSession>, complete: Boolean) = synchronized(lock) {
        // Remove stale legacy up_* duplicates
        sessions.keys.removeIf { it.startsWith("up_") }
        if (complete) {
            val syncedIds = synced.mapTo(HashSet()) { it.id }
            sessions.keys.removeIf { it.startsWith("jani_") && it !in syncedIds }
        }
        for (s in synced) {
            val prev = sessions[s.id]
            sessions[s.id] = if (prev != null) {
                s.copy(
                    summary = prev.summary.ifBlank { s.summary },
                    settings = prev.settings,
                )
            } else s
        }
        persistSessionsLocked()
    }

    fun deleteSession(sessionId: String) = synchronized(lock) {
        sessions.remove(sessionId)
        messagesCache.remove(sessionId)
        File(sessionsDir(), "$sessionId.json").delete()
        persistSessionsLocked()
    }

    private fun persistSessionsLocked() {
        writeTextAtomic(
            File(accountDir(), "sessions.json"),
            orbitJson.encodeToString(ListSerializer(OrbitChatSession.serializer()), sessions.values.toList()),
        )
    }

    fun getMessages(sessionId: String): List<OrbitChatMessage> = synchronized(lock) {
        messagesCache[sessionId]?.let { return it }
        val file = File(sessionsDir(), "$sessionId.json")
        val loaded = if (file.exists()) {
            runCatching {
                orbitJson.decodeFromString(ListSerializer(OrbitChatMessage.serializer()), file.readText())
            }.getOrDefault(emptyList())
        } else {
            emptyList()
        }
        messagesCache[sessionId] = loaded
        loaded
    }

    fun saveMessages(sessionId: String, msgs: List<OrbitChatMessage>) = synchronized(lock) {
        messagesCache[sessionId] = msgs
        writeTextAtomic(
            File(sessionsDir(), "$sessionId.json"),
            orbitJson.encodeToString(ListSerializer(OrbitChatMessage.serializer()), msgs),
        )
        sessions[sessionId]?.let { cur ->
            val lastPreview = msgs.lastOrNull()?.activeContent?.take(120)?.replace('\n', ' ').orEmpty()
            sessions[sessionId] = cur.copy(
                lastMessagePreview = lastPreview.ifBlank { cur.lastMessagePreview },
                messageCount = msgs.size,
                updatedAt = System.currentTimeMillis(),
            )
            persistSessionsLocked()
        }
    }

    fun clearGlobalCaches() = synchronized(lock) {
        val keep = savedIds.toSet()
        cards.entries.removeIf { it.key !in keep }
        creators.clear()
        persistCardsLocked()
        persistCreatorsLocked()
    }
}
