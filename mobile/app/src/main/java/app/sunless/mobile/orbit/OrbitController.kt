package app.sunless.mobile.orbit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.UUID

class OrbitController(
    private val scope: CoroutineScope,
    private val onToast: (String) -> Unit,
) {
    val store = OrbitStore()
    val client = OrbitClient(store)

    private val _accountPool = MutableStateFlow(client.getPool())
    val accountPool: StateFlow<OrbitAccountPool> = _accountPool.asStateFlow()

    private val _prefs = MutableStateFlow(client.getPrefs())
    val prefs: StateFlow<OrbitPrefs> = _prefs.asStateFlow()

    // Discover
    private val _searchParams = MutableStateFlow(OrbitSearchParams())
    val searchParams: StateFlow<OrbitSearchParams> = _searchParams.asStateFlow()

    private val _discoverCards = MutableStateFlow<List<OrbitCard>>(emptyList())
    val discoverCards: StateFlow<List<OrbitCard>> = _discoverCards.asStateFlow()

    private val _discoverLoading = MutableStateFlow(false)
    val discoverLoading: StateFlow<Boolean> = _discoverLoading.asStateFlow()

    private val _discoverHasMore = MutableStateFlow(false)
    val discoverHasMore: StateFlow<Boolean> = _discoverHasMore.asStateFlow()

    private val _discoverError = MutableStateFlow<String?>(null)
    val discoverError: StateFlow<String?> = _discoverError.asStateFlow()

    private val _officialTags = MutableStateFlow<List<OrbitOfficialTag>>(emptyList())
    val officialTags: StateFlow<List<OrbitOfficialTag>> = _officialTags.asStateFlow()

    // Library
    private val _savedIds = MutableStateFlow(store.getSavedIds().toSet())
    val savedIds: StateFlow<Set<String>> = _savedIds.asStateFlow()

    private val _savedCards = MutableStateFlow(store.getSavedCards())
    val savedCards: StateFlow<List<OrbitCard>> = _savedCards.asStateFlow()

    private val _recentCards = MutableStateFlow(store.getRecentCards())
    val recentCards: StateFlow<List<OrbitCard>> = _recentCards.asStateFlow()

    private val _syncingLibrary = MutableStateFlow(false)
    val syncingLibrary: StateFlow<Boolean> = _syncingLibrary.asStateFlow()

    // Following
    private val _followingIds = MutableStateFlow(store.getFollowingIds().toSet())
    val followingIds: StateFlow<Set<String>> = _followingIds.asStateFlow()

    private val _followedCreators = MutableStateFlow(store.getFollowedCreators())
    val followedCreators: StateFlow<List<OrbitCreator>> = _followedCreators.asStateFlow()

    private val _followingFeed = MutableStateFlow<List<OrbitCard>>(emptyList())
    val followingFeed: StateFlow<List<OrbitCard>> = _followingFeed.asStateFlow()

    private val _syncingFollowing = MutableStateFlow(false)
    val syncingFollowing: StateFlow<Boolean> = _syncingFollowing.asStateFlow()

    // Personas
    private val _personas = MutableStateFlow(store.getPersonas())
    val personas: StateFlow<List<OrbitPersona>> = _personas.asStateFlow()

    // Chats
    private val _sessions = MutableStateFlow(store.getSessions())
    val sessions: StateFlow<List<OrbitChatSession>> = _sessions.asStateFlow()

    private val _syncingChats = MutableStateFlow(false)
    val syncingChats: StateFlow<Boolean> = _syncingChats.asStateFlow()

    // Active Overlays
    private val _selectedBot = MutableStateFlow<OrbitCard?>(null)
    val selectedBot: StateFlow<OrbitCard?> = _selectedBot.asStateFlow()

    private val _selectedBotReviews = MutableStateFlow(OrbitReviewsResult())
    val selectedBotReviews: StateFlow<OrbitReviewsResult> = _selectedBotReviews.asStateFlow()

    private val _loadingBotDetail = MutableStateFlow(false)
    val loadingBotDetail: StateFlow<Boolean> = _loadingBotDetail.asStateFlow()

    private val _selectedCreator = MutableStateFlow<OrbitCreatorProfileResult?>(null)
    val selectedCreator: StateFlow<OrbitCreatorProfileResult?> = _selectedCreator.asStateFlow()

    private val _loadingCreator = MutableStateFlow(false)
    val loadingCreator: StateFlow<Boolean> = _loadingCreator.asStateFlow()

    // Active RP Chat
    private val _activeSession = MutableStateFlow<OrbitChatSession?>(null)
    val activeSession: StateFlow<OrbitChatSession?> = _activeSession.asStateFlow()

    private val _activeMessages = MutableStateFlow<List<OrbitChatMessage>>(emptyList())
    val activeMessages: StateFlow<List<OrbitChatMessage>> = _activeMessages.asStateFlow()

    private val _streamingText = MutableStateFlow<String?>(null)
    val streamingText: StateFlow<String?> = _streamingText.asStateFlow()

    private val _isStreaming = MutableStateFlow(false)
    val isStreaming: StateFlow<Boolean> = _isStreaming.asStateFlow()

    private var streamJob: Job? = null
    private var discoverLoadedOnce = false

    private fun refreshAccountSnapshots() {
        _accountPool.value = client.getPool()
        _savedIds.value = store.getSavedIds().toSet()
        _savedCards.value = store.getSavedCards()
        _recentCards.value = store.getRecentCards()
        _followingIds.value = store.getFollowingIds().toSet()
        _followedCreators.value = store.getFollowedCreators()
        _personas.value = store.getPersonas()
        _sessions.value = store.getSessions()
    }

    // ---- Accounts & Prefs ----

    fun addAccount(rawInput: String, source: String = "pasted", onDone: (Boolean) -> Unit = {}) {
        val res = client.addOrUpdateAccount(rawInput, source)
        res.onSuccess { acc ->
            refreshAccountSnapshots()
            onToast("Signed in as ${acc.username}")
            syncFavorites()
            syncFollowing()
            syncChats()
            onDone(true)
        }.onFailure { err ->
            onToast(err.message ?: "Invalid session")
            onDone(false)
        }
    }

    fun switchAccount(userId: String) {
        client.switchAccount(userId)
        _activeSession.value = null
        _followingFeed.value = emptyList()
        refreshAccountSnapshots()
        val name = client.getActiveAccount()?.username ?: "Account"
        onToast("Switched to $name")
    }

    fun removeAccount(userId: String) {
        client.removeAccount(userId)
        _activeSession.value = null
        refreshAccountSnapshots()
        onToast("Account removed")
    }

    fun updatePrefs(transform: (OrbitPrefs) -> OrbitPrefs) {
        _prefs.value = client.updatePrefs(transform)
    }

    fun clearCaches() {
        store.clearGlobalCaches()
        _discoverCards.value = emptyList()
        discoverLoadedOnce = false
        onToast("Orbit cache cleared")
    }

    // ---- Discover ----

    fun ensureDiscoverLoaded() {
        if (!discoverLoadedOnce && !_discoverLoading.value) {
            discoverLoadedOnce = true
            loadDiscover(reset = true)
            loadOfficialTags()
        }
    }

    fun loadOfficialTags() {
        if (_officialTags.value.isNotEmpty()) return
        scope.launch {
            val tags = client.listOfficialTags()
            if (tags.isNotEmpty()) _officialTags.value = tags
        }
    }

    fun updateSearchParams(transform: (OrbitSearchParams) -> OrbitSearchParams) {
        _searchParams.value = transform(_searchParams.value).copy(page = 1)
        loadDiscover(reset = true)
    }

    fun submitSearchQuery(query: String) {
        val botId = extractBotId(query)
        if (botId != null) {
            openBotById(botId)
            return
        }
        updateSearchParams { it.copy(search = query.trim()) }
    }

    fun loadDiscover(reset: Boolean = false) {
        if (_discoverLoading.value) return
        val nextPage = if (reset) 1 else _searchParams.value.page + 1
        val params = _searchParams.value.copy(page = nextPage)
        _searchParams.value = params
        _discoverLoading.value = true
        _discoverError.value = null
        scope.launch {
            val res = client.searchCards(params)
            _discoverLoading.value = false
            if (res.error != null && res.cards.isEmpty()) {
                _discoverError.value = res.error
            } else {
                _discoverCards.value = if (reset) res.cards else (_discoverCards.value + res.cards).distinctBy { it.id }
                _discoverHasMore.value = res.hasMore
            }
        }
    }

    // ---- Library ----

    fun syncFavorites() {
        if (_syncingLibrary.value) return
        _syncingLibrary.value = true
        scope.launch {
            val res = client.syncFavorites()
            _syncingLibrary.value = false
            res.onSuccess {
                _savedIds.value = store.getSavedIds().toSet()
                _savedCards.value = it
            }.onFailure { err ->
                if (client.getActiveAccount() != null) onToast(err.message ?: "Favorites sync failed")
            }
        }
    }

    fun toggleFavorite(card: OrbitCard) {
        val isSaved = card.id in _savedIds.value
        scope.launch {
            if (isSaved) {
                client.removeFavorite(card.id)
                onToast("Removed from Library")
            } else {
                client.saveFavorite(card)
                onToast("Saved to Library")
            }
            _savedIds.value = store.getSavedIds().toSet()
            _savedCards.value = store.getSavedCards()
        }
    }

    // ---- Following ----

    fun syncFollowing() {
        if (_syncingFollowing.value) return
        _syncingFollowing.value = true
        scope.launch {
            client.syncFollowing()
            val feed = client.fetchFollowingFeed(page = 1)
            _syncingFollowing.value = false
            _followingIds.value = store.getFollowingIds().toSet()
            _followedCreators.value = store.getFollowedCreators()
            if (feed.cards.isNotEmpty()) _followingFeed.value = feed.cards
        }
    }

    fun toggleFollowCreator(creator: OrbitCreator) {
        val isFollowing = creator.id in _followingIds.value
        scope.launch {
            if (isFollowing) {
                client.unfollowCreator(creator.id)
                onToast("Unfollowed ${creator.name.ifBlank { creator.username }}")
            } else {
                client.followCreator(creator.id, creator)
                onToast("Following ${creator.name.ifBlank { creator.username }}")
            }
            _followingIds.value = store.getFollowingIds().toSet()
            _followedCreators.value = store.getFollowedCreators()
        }
    }

    // ---- Bot Detail & Creator Profile Overlays ----

    fun openBot(card: OrbitCard) {
        store.upsertCard(card)
        store.markRecent(card.id)
        _recentCards.value = store.getRecentCards()
        _selectedBot.value = store.getCard(card.id) ?: card
        _selectedBotReviews.value = OrbitReviewsResult()
        _loadingBotDetail.value = true
        scope.launch {
            val fresh = client.fetchBotDetails(card.id)
            if (fresh != null) _selectedBot.value = fresh
            _loadingBotDetail.value = false
            val rev = client.fetchBotReviews(card.id)
            _selectedBotReviews.value = rev
        }
    }

    fun openBotById(botId: String) {
        val cached = store.getCard(botId)
        if (cached != null) {
            openBot(cached)
            return
        }
        _selectedBot.value = OrbitCard(id = botId, name = "Loading…")
        _loadingBotDetail.value = true
        scope.launch {
            val fresh = client.fetchBotDetails(botId)
            _loadingBotDetail.value = false
            if (fresh != null) {
                store.markRecent(fresh.id)
                _recentCards.value = store.getRecentCards()
                _selectedBot.value = fresh
                _selectedBotReviews.value = client.fetchBotReviews(botId)
            } else {
                _selectedBot.value = null
                onToast("Bot not found")
            }
        }
    }

    fun closeBotDetail() {
        _selectedBot.value = null
    }

    fun postReview(botId: String, content: String, isPositive: Boolean = true) {
        if (content.isBlank()) return
        scope.launch {
            client.postBotReview(botId, content, isPositive)
                .onSuccess {
                    onToast("Review posted")
                    _selectedBotReviews.value = client.fetchBotReviews(botId)
                }
                .onFailure { onToast(it.message ?: "Failed to post review") }
        }
    }

    fun openCreator(creatorId: String, fallbackName: String = "") {
        if (creatorId.isBlank()) return
        val cached = store.getCreator(creatorId) ?: OrbitCreator(id = creatorId, name = fallbackName.ifBlank { creatorId.take(10) })
        _selectedCreator.value = OrbitCreatorProfileResult(creator = cached)
        _loadingCreator.value = true
        scope.launch {
            val res = client.fetchCreatorProfile(creatorId)
            _loadingCreator.value = false
            if (res != null) _selectedCreator.value = res
        }
    }

    fun closeCreatorProfile() {
        _selectedCreator.value = null
    }

    // ---- Personas ----

    fun savePersona(persona: OrbitPersona) {
        store.upsertPersona(persona)
        _personas.value = store.getPersonas()
        onToast("Persona saved")
    }

    fun deletePersona(id: String) {
        store.deletePersona(id)
        _personas.value = store.getPersonas()
    }

    fun setDefaultPersona(id: String) {
        store.setDefaultPersona(id)
        _personas.value = store.getPersonas()
    }

    // ---- Chats & RP Streaming ----

    fun syncChats() {
        if (_syncingChats.value) return
        _syncingChats.value = true
        scope.launch {
            val res = client.syncChats()
            _syncingChats.value = false
            res.onSuccess { _sessions.value = it }
                .onFailure { err ->
                    if (client.getActiveAccount() != null) onToast(err.message ?: "Chat sync failed")
                }
        }
    }

    fun startOrOpenChat(card: OrbitCard, forceNew: Boolean = false) {
        val existing = if (!forceNew) store.findSessionForBot(card.id) else null
        if (existing != null) {
            openChatSession(existing)
            return
        }
        val persona = store.getActivePersona()
        val (session, msgs) = OrbitChatEngine.createLocalSession(card, persona, _prefs.value)
        store.upsertSession(session)
        store.saveMessages(session.id, msgs)
        _sessions.value = store.getSessions()
        _selectedBot.value = null
        _selectedCreator.value = null
        _activeSession.value = session
        _activeMessages.value = msgs
    }

    fun openChatSession(session: OrbitChatSession) {
        _selectedBot.value = null
        _selectedCreator.value = null
        _activeSession.value = session
        val local = store.getMessages(session.id)
        _activeMessages.value = local
        if (local.isEmpty() && session.upstreamChatId != null) {
            scope.launch {
                val hydrated = client.hydrateSessionUpstream(session)
                if (_activeSession.value?.id == session.id) {
                    _activeMessages.value = hydrated
                }
                _sessions.value = store.getSessions()
            }
        }
        if (store.getCard(session.botId)?.personality.isNullOrBlank()) {
            scope.launch { client.fetchBotDetails(session.botId) }
        }
    }

    fun closeActiveChat() {
        stopStreaming()
        _activeSession.value = null
    }

    fun deleteChatSession(session: OrbitChatSession) {
        if (_activeSession.value?.id == session.id) closeActiveChat()
        scope.launch {
            client.deleteSessionUpstream(session)
            _sessions.value = store.getSessions()
            onToast("Chat deleted")
        }
    }

    fun updateActiveSession(transform: (OrbitChatSession) -> OrbitChatSession) {
        val cur = _activeSession.value ?: return
        val next = transform(cur)
        store.upsertSession(next)
        _activeSession.value = next
        _sessions.value = store.getSessions()
    }

    fun sendUserMessage(text: String) {
        val clean = text.trim()
        val session = _activeSession.value ?: return
        if (clean.isEmpty() || _isStreaming.value) return
        val userMsg = OrbitChatMessage(
            id = "m_${UUID.randomUUID().toString().take(8)}",
            role = "user",
            content = clean,
            timestamp = System.currentTimeMillis(),
        )
        val updated = _activeMessages.value + userMsg
        _activeMessages.value = updated
        store.saveMessages(session.id, updated)
        _sessions.value = store.getSessions()

        if (session.settings.syncUpstream && session.upstreamChatId != null) {
            scope.launch { client.pushChatMessageUpstream(session, userMsg) }
        }
        triggerAssistantReply(session, updated, appendSwipeToLast = false)
    }

    fun regenerateLastReply() {
        val session = _activeSession.value ?: return
        if (_isStreaming.value) return
        val msgs = _activeMessages.value
        val last = msgs.lastOrNull()
        if (last != null && last.role == "assistant") {
            triggerAssistantReply(session, msgs.dropLast(1), appendSwipeToLast = true, targetMsg = last)
        } else {
            triggerAssistantReply(session, msgs, appendSwipeToLast = false)
        }
    }

    fun swipeMessage(messageId: String, delta: Int) {
        val session = _activeSession.value ?: return
        val msgs = _activeMessages.value.map { m ->
            if (m.id != messageId || m.swipes.size <= 1) m
            else {
                val nextIdx = (m.swipeIdx + delta).coerceIn(0, m.swipes.lastIndex)
                m.copy(swipeIdx = nextIdx, content = m.swipes[nextIdx].content)
            }
        }
        _activeMessages.value = msgs
        store.saveMessages(session.id, msgs)
    }

    fun editMessage(messageId: String, newContent: String) {
        val session = _activeSession.value ?: return
        val msgs = _activeMessages.value.map { m ->
            if (m.id != messageId) m
            else {
                val nextSwipes = if (m.swipes.isEmpty()) emptyList() else m.swipes.toMutableList().apply {
                    val idx = m.swipeIdx.coerceIn(0, lastIndex)
                    set(idx, get(idx).copy(content = newContent))
                }
                m.copy(content = newContent, swipes = nextSwipes)
            }
        }
        _activeMessages.value = msgs
        store.saveMessages(session.id, msgs)
    }

    fun deleteMessageAndAfter(messageId: String) {
        val session = _activeSession.value ?: return
        val idx = _activeMessages.value.indexOfFirst { it.id == messageId }
        if (idx < 0) return
        val trimmed = _activeMessages.value.take(idx)
        _activeMessages.value = trimmed
        store.saveMessages(session.id, trimmed)
        _sessions.value = store.getSessions()
    }

    fun stopStreaming() {
        streamJob?.cancel()
        streamJob = null
        _isStreaming.value = false
        _streamingText.value = null
    }

    private fun triggerAssistantReply(
        session: OrbitChatSession,
        historyForPrompt: List<OrbitChatMessage>,
        appendSwipeToLast: Boolean,
        targetMsg: OrbitChatMessage? = null,
    ) {
        stopStreaming()
        _isStreaming.value = true
        _streamingText.value = ""
        streamJob = scope.launch {
            val card = store.getCard(session.botId)
            val persona = store.getPersonas().firstOrNull { it.id == session.personaId } ?: store.getActivePersona()
            val result = OrbitChatEngine.generateReply(
                card = card,
                persona = persona,
                session = session,
                history = historyForPrompt,
                prefs = _prefs.value,
                onDelta = { partial -> _streamingText.value = partial },
            )
            _isStreaming.value = false
            _streamingText.value = null
            result.onSuccess { replyText ->
                val cleanReply = replyText.trim()
                if (cleanReply.isEmpty()) return@onSuccess
                val finalMsgs = if (appendSwipeToLast && targetMsg != null) {
                    val baseSwipes = targetMsg.swipes.ifEmpty {
                        listOf(OrbitChatSwipe(id = targetMsg.id, content = targetMsg.content, timestamp = targetMsg.timestamp))
                    }
                    val nextSwipes = baseSwipes + OrbitChatSwipe(
                        id = "sw_${UUID.randomUUID().toString().take(8)}",
                        content = cleanReply,
                        timestamp = System.currentTimeMillis(),
                    )
                    val updatedTarget = targetMsg.copy(
                        content = cleanReply,
                        swipes = nextSwipes,
                        swipeIdx = nextSwipes.lastIndex,
                    )
                    historyForPrompt + updatedTarget
                } else {
                    val assistantMsg = OrbitChatMessage(
                        id = "m_${UUID.randomUUID().toString().take(8)}",
                        role = "assistant",
                        author = session.botName,
                        avatar = session.botAvatar,
                        content = cleanReply,
                        timestamp = System.currentTimeMillis(),
                    )
                    historyForPrompt + assistantMsg
                }
                _activeMessages.value = finalMsgs
                store.saveMessages(session.id, finalMsgs)
                _sessions.value = store.getSessions()
                if (session.settings.syncUpstream && session.upstreamChatId != null) {
                    val lastM = finalMsgs.lastOrNull()
                    if (lastM != null) client.pushChatMessageUpstream(session, lastM)
                }
            }.onFailure { err ->
                onToast(err.message ?: "Generation failed")
            }
        }
    }
}
