package app.sunless.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.sunless.mobile.data.Access
import app.sunless.mobile.data.CatalogDefaults
import app.sunless.mobile.data.DeviceCaps
import app.sunless.mobile.engine.RoomRuntime
import app.sunless.mobile.ui.components.H
import app.sunless.mobile.ui.components.Haptics
import app.sunless.mobile.ui.components.LocalCalm
import app.sunless.mobile.ui.components.LocalHaptics
import app.sunless.mobile.ui.components.LocalReveal
import app.sunless.mobile.ui.components.LocalS
import app.sunless.mobile.ui.components.LocalShared
import app.sunless.mobile.ui.components.LocalVm
import app.sunless.mobile.ui.components.OrionToastPill
import app.sunless.mobile.ui.components.Sym
import app.sunless.mobile.ui.components.ThemeRevealController
import app.sunless.mobile.ui.components.ThemeRevealHost
import app.sunless.mobile.ui.screens.AccessScreen
import app.sunless.mobile.ui.screens.BrowserScreen
import app.sunless.mobile.ui.screens.CookieStackerScreen
import app.sunless.mobile.ui.screens.ModelsScreen
import app.sunless.mobile.ui.screens.OnboardingScreen
import app.sunless.mobile.ui.screens.RevealSidebarScaffold
import app.sunless.mobile.ui.screens.RoomPanelDrawer
import app.sunless.mobile.ui.screens.RoomScreen
import app.sunless.mobile.ui.screens.SearchAction
import app.sunless.mobile.ui.screens.SectionTopBar
import app.sunless.mobile.ui.screens.SettingsScreen
import app.sunless.mobile.ui.screens.SidebarPanel
import app.sunless.mobile.ui.screens.SidebarSearchDialog
import app.sunless.mobile.ui.screens.WaitingScreen
import app.sunless.mobile.web.SingularityWebShell
import app.sunless.mobile.ui.theme.HySailsTheme

@Composable
fun RootShell(vm: MainViewModel) {
    val context = LocalContext.current
    val settings by vm.settings.collectAsStateWithLifecycle()
    val activeTab by vm.activeTab.collectAsStateWithLifecycle()
    val activeRoomId by vm.activeRoomId.collectAsStateWithLifecycle()
    val rooms by vm.rooms.collectAsStateWithLifecycle()
    val runtimes by vm.runtimes.collectAsStateWithLifecycle()
    val ledger by vm.ledger.collectAsStateWithLifecycle()
    val vaultVer by vm.vaultVersion.collectAsStateWithLifecycle()
    val eventsVersion by vm.eventsVersion.collectAsStateWithLifecycle()
    val checkingAllAgents by vm.checkingAllAgents.collectAsStateWithLifecycle()
    val orbitUnreadNotifs by vm.orbitUnreadNotifs.collectAsStateWithLifecycle()

    val haptics = remember(context) { Haptics(context) }
    haptics.enabled = settings.hapticsEnabled
    haptics.calm = settings.calm

    val revealController = remember { ThemeRevealController() }

    val readyAgentsCount = remember(settings, vaultVer, ledger) {
        vm.readyAgentIds().count { settings.demoMode || !it.startsWith("demo-") }
    }
    val waitingCount = remember(rooms, runtimes) {
        rooms.count { r -> !r.archived && runtimes[r.id]?.pending != null }
    }

    val activeRoom = remember(rooms, activeRoomId) {
        rooms.firstOrNull { it.id == activeRoomId } ?: rooms.firstOrNull { !it.archived }
    }
    val rightPanelAvailable = activeTab == "room" && activeRoom != null

    var sidebarOpen by rememberSaveable { mutableStateOf(false) }
    var rightPanelOpen by rememberSaveable { mutableStateOf(false) }
    var searchOpen by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(activeTab) {
        if (activeTab != "room" && rightPanelOpen) {
            rightPanelOpen = false
        }
    }

    fun launchPack(packId: String) {
        val pack = CatalogDefaults.packs.firstOrNull { it.id == packId }
        val ready = vm.readyAgentIds()
        val chosen = pack?.crew?.filter { it in ready }.orEmpty()
        vm.createRoom(
            name = pack?.name ?: "New room",
            crew = chosen,
            packId = pack?.id,
            starterPrompt = pack?.ideas?.firstOrNull(),
            isDemo = settings.demoMode,
        )
    }

    fun launchPlaybook(title: String, prompt: String) {
        vm.createRoom(
            name = title,
            crew = emptyList(),
            access = Access.WORKSPACE,
            starterPrompt = prompt,
            isDemo = settings.demoMode,
        )
    }

    fun executeSearch(action: SearchAction) {
        searchOpen = false
        when (action) {
            SearchAction.NewRoom -> {
                vm.createBlankChat(switchTab = true)
                sidebarOpen = false
            }
            is SearchAction.OpenRoom -> {
                vm.openRoom(action.roomId)
                sidebarOpen = false
            }
            is SearchAction.NavigateTab -> {
                vm.setTab(action.tabId)
                sidebarOpen = false
            }
            is SearchAction.CreateFromPack -> {
                launchPack(action.packId)
                sidebarOpen = false
            }
            is SearchAction.CreateFromPlaybook -> {
                launchPlaybook(action.title, action.prompt)
                sidebarOpen = false
            }
            SearchAction.ToggleTheme -> {
                val nextMode = if (settings.isDark) "light" else "dark"
                vm.updateSettings { it.copy(themeMode = nextMode) }
            }
            is SearchAction.SetDefaultAccess -> {
                vm.setAccessForActiveRoom(action.modeName)
            }
        }
    }

    CompositionLocalProvider(
        LocalVm provides vm,
        LocalS provides settings,
        LocalHaptics provides haptics,
        LocalCalm provides settings.calm,
        LocalReveal provides revealController,
    ) {
        HySailsTheme(settings = settings) {
            ThemeRevealHost(
                controller = revealController,
                disableAnimations = settings.disableAnimations || DeviceCaps.lowEnd,
            ) {
                BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
                    val wide = maxWidth >= 600.dp

                    AtmosphericBackdrop(
                        oled = settings.isOled,
                        calm = settings.calm,
                        flatMonochrome = !settings.onboarded || ((settings.paletteId == "singularity" || settings.paletteId == "hysails") && !settings.customPaletteEnabled && !settings.materialYou),
                    )

                    if (!settings.onboarded) {
                        Scaffold(
                            containerColor = Color.Transparent,
                            contentColor = MaterialTheme.colorScheme.onBackground,
                            contentWindowInsets = WindowInsets(0, 0, 0, 0),
                            snackbarHost = {
                                SnackbarHost(vm.snackbarHostState) { data ->
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .navigationBarsPadding()
                                            .padding(bottom = 16.dp),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        OrionToastPill(data.visuals.message)
                                    }
                                }
                            },
                        ) { inner ->
                            Box(modifier = Modifier.fillMaxSize().padding(inner)) {
                                OnboardingScreen()
                            }
                        }
                    } else {
                        BackHandler(enabled = !sidebarOpen && !(rightPanelAvailable && rightPanelOpen) && activeTab != "room") {
                            vm.setTab("room")
                        }

                        val holder = rememberSaveableStateHolder()

                        Scaffold(
                            containerColor = Color.Transparent,
                            contentColor = MaterialTheme.colorScheme.onBackground,
                            contentWindowInsets = WindowInsets(0, 0, 0, 0),
                            snackbarHost = {
                                SnackbarHost(vm.snackbarHostState) { data ->
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .navigationBarsPadding()
                                            .padding(bottom = if (activeTab == "room" && !sidebarOpen && !rightPanelOpen) 92.dp else 20.dp),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        OrionToastPill(data.visuals.message)
                                    }
                                }
                            },
                        ) { inner ->
                            SharedTransitionLayout {
                                CompositionLocalProvider(LocalShared provides this) {
                                    @Composable
                                    fun SidebarContent(showClose: Boolean) {
                                        SidebarPanel(
                                            activeTab = activeTab,
                                            activeRoomId = activeRoomId,
                                            rooms = rooms,
                                            runtimes = runtimes,
                                            readyAgentsCount = readyAgentsCount,
                                            searchOpen = searchOpen,
                                            showCloseButton = showClose,
                                            onClose = { sidebarOpen = false },
                                            onNewRoom = {
                                                vm.createBlankChat(switchTab = true)
                                                sidebarOpen = false
                                                rightPanelOpen = false
                                            },
                                            onOpenSearch = {
                                                searchOpen = true
                                            },
                                            onNavigateTab = { tab ->
                                                vm.setTab(tab)
                                                sidebarOpen = false
                                                rightPanelOpen = false
                                            },
                                            onSelectRoom = { roomId ->
                                                vm.openRoom(roomId)
                                                sidebarOpen = false
                                                rightPanelOpen = false
                                            },
                                            onTogglePin = { roomId -> vm.togglePin(roomId) },
                                            onSetArchived = { roomId, arch -> vm.setArchived(roomId, arch) },
                                            onDeleteRoom = { roomId -> vm.deleteRoom(roomId) },
                                        )
                                    }

                                    @Composable
                                    fun RoomRightPanelContent(
                                        showClose: Boolean,
                                        visible: Boolean,
                                    ) {
                                        val r = activeRoom ?: return
                                        val events = remember(r.id, eventsVersion) { vm.eventsFor(r.id) }
                                        val panelAgents = remember(settings, vaultVer) { vm.allAgents() }
                                        val ready = remember(settings, vaultVer, ledger) { vm.readyAgentIds() }
                                        RoomPanelDrawer(
                                            room = r,
                                            events = events,
                                            runtime = runtimes[r.id] ?: RoomRuntime(),
                                            agents = panelAgents,
                                            readyAgentIds = ready,
                                            ledger = ledger,
                                            settings = settings,
                                            visible = visible,
                                            showCloseButton = showClose,
                                            onClose = { rightPanelOpen = false },
                                            onUpdateBlock = { bid, text -> vm.updateMemoryBlock(r.id, bid, text) },
                                            onSetWorkspace = { uri -> vm.setWorkspace(r.id, uri) },
                                            onToast = { msg -> vm.toast(msg) },
                                        )
                                    }

                                    @Composable
                                    fun ActiveSheetContent() {
                                        Column(
                                            modifier = Modifier
                                                .fillMaxSize()
                                                .background(MaterialTheme.colorScheme.background),
                                        ) {
                                            if (activeTab != "room") {
                                                val isOrbitTab = activeTab.startsWith("orbit:")
                                                val ink = MaterialTheme.colorScheme.onBackground
                                                val ground = MaterialTheme.colorScheme.background
                                                SectionTopBar(
                                                    title = sectionTitleForTab(activeTab),
                                                    showMenuButton = !wide,
                                                    onOpenSidebar = {
                                                        haptics.play(H.SELECTION)
                                                        rightPanelOpen = false
                                                        sidebarOpen = true
                                                    },
                                                    onNewChat = {
                                                        haptics.play(H.LIGHT)
                                                        vm.createBlankChat(switchTab = true)
                                                        sidebarOpen = false
                                                        rightPanelOpen = false
                                                    },
                                                    rightAction = if (isOrbitTab) {
                                                        {
                                                            Row(
                                                                verticalAlignment = Alignment.CenterVertically,
                                                                horizontalArrangement = Arrangement.spacedBy(2.dp),
                                                            ) {
                                                                Box(
                                                                    modifier = Modifier
                                                                        .size(38.dp)
                                                                        .clip(RoundedCornerShape(10.dp))
                                                                        .clickable(role = Role.Button) {
                                                                            haptics.play(H.SELECTION)
                                                                            vm.triggerOrbitAction("search")
                                                                        },
                                                                    contentAlignment = Alignment.Center,
                                                                ) {
                                                                    Icon(
                                                                        imageVector = Sym.Search,
                                                                        contentDescription = "Search Orbit",
                                                                        tint = ink,
                                                                        modifier = Modifier.size(19.dp),
                                                                    )
                                                                }
                                                                Box(
                                                                    modifier = Modifier
                                                                        .size(38.dp)
                                                                        .clip(RoundedCornerShape(10.dp))
                                                                        .clickable(role = Role.Button) {
                                                                            haptics.play(H.SELECTION)
                                                                            vm.triggerOrbitAction("notifs")
                                                                        },
                                                                    contentAlignment = Alignment.Center,
                                                                ) {
                                                                    Icon(
                                                                        imageVector = Sym.Bell,
                                                                        contentDescription = "Notifications",
                                                                        tint = ink,
                                                                        modifier = Modifier.size(19.dp),
                                                                    )
                                                                    if (orbitUnreadNotifs > 0) {
                                                                        Box(
                                                                            modifier = Modifier
                                                                                .align(Alignment.TopEnd)
                                                                                .padding(top = 5.dp, end = 4.dp)
                                                                                .clip(CircleShape)
                                                                                .background(ink)
                                                                                .padding(horizontal = 4.dp, vertical = 1.dp),
                                                                            contentAlignment = Alignment.Center,
                                                                        ) {
                                                                            Text(
                                                                                text = if (orbitUnreadNotifs > 99) "99+" else orbitUnreadNotifs.toString(),
                                                                                color = ground,
                                                                                fontSize = 8.5.sp,
                                                                                fontWeight = FontWeight.Bold,
                                                                                lineHeight = 9.sp,
                                                                            )
                                                                        }
                                                                    }
                                                                }
                                                            }
                                                        }
                                                    } else null,
                                                )
                                            }

                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .fillMaxWidth()
                                                    .then(
                                                        if (activeTab != "room") {
                                                            Modifier.consumeWindowInsets(WindowInsets.statusBars)
                                                        } else {
                                                            Modifier
                                                        },
                                                    ),
                                            ) {
                                                val isWebSpaceTab = activeTab == "loregate" || activeTab.startsWith("orbit:") || activeTab == "collab:chat"
                                                Crossfade(
                                                    targetState = if (isWebSpaceTab) "web_space" else activeTab,
                                                    label = "rootTab",
                                                ) { tab ->
                                                    holder.SaveableStateProvider(tab) {
                                                        when (tab) {
                                                            "web_space" -> SingularityWebShell(vm = vm, activeTab = activeTab)
                                                            "room" -> RoomScreen(
                                                                showMenuButton = !wide,
                                                                rightPanelOpen = rightPanelOpen,
                                                                onOpenSidebar = {
                                                                    rightPanelOpen = false
                                                                    sidebarOpen = true
                                                                },
                                                                onToggleRightPanel = {
                                                                    val next = !rightPanelOpen
                                                                    rightPanelOpen = next
                                                                    if (next) sidebarOpen = false
                                                                },
                                                            )
                                                            "models" -> ModelsScreen()
                                                            "cookies" -> CookieStackerScreen(
                                                                onOpenBrowserUrl = { url -> vm.openBrowser(url) },
                                                            )
                                                            "access" -> AccessScreen()
                                                            "browser" -> {
                                                                val bUrl by vm.browserUrl.collectAsStateWithLifecycle()
                                                                BrowserScreen(initialUrl = bUrl)
                                                            }
                                                            "waiting" -> WaitingScreen(
                                                                rooms = rooms,
                                                                runtimes = runtimes,
                                                                onOpenRoom = { rid -> vm.openRoom(rid) },
                                                                onResolve = { aid, allow -> vm.resolveApproval(aid, allow) },
                                                            )
                                                            "settings" -> SettingsScreen()
                                                            else -> RoomScreen(
                                                                showMenuButton = !wide,
                                                                rightPanelOpen = rightPanelOpen,
                                                                onOpenSidebar = {
                                                                    rightPanelOpen = false
                                                                    sidebarOpen = true
                                                                },
                                                                onToggleRightPanel = {
                                                                    val next = !rightPanelOpen
                                                                    rightPanelOpen = next
                                                                    if (next) sidebarOpen = false
                                                                },
                                                            )
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }

                                    if (wide) {
                                        BackHandler(enabled = rightPanelAvailable && rightPanelOpen) {
                                            rightPanelOpen = false
                                        }
                                        Row(
                                            modifier = Modifier
                                                .fillMaxSize()
                                                .padding(inner)
                                                .background(MaterialTheme.colorScheme.background),
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .width(260.dp)
                                                    .fillMaxHeight(),
                                            ) {
                                                SidebarContent(showClose = false)
                                            }
                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .fillMaxHeight()
                                                    .padding(top = 8.dp, end = 8.dp, bottom = 8.dp)
                                                    .clip(RoundedCornerShape(12.dp))
                                                    .border(
                                                        1.dp,
                                                        MaterialTheme.colorScheme.outlineVariant,
                                                        RoundedCornerShape(12.dp),
                                                    ),
                                            ) {
                                                ActiveSheetContent()
                                            }
                                            if (rightPanelAvailable && rightPanelOpen) {
                                                Box(
                                                    modifier = Modifier
                                                        .width(320.dp)
                                                        .fillMaxHeight()
                                                        .padding(top = 8.dp, end = 8.dp, bottom = 8.dp)
                                                        .clip(RoundedCornerShape(12.dp))
                                                        .border(
                                                            1.dp,
                                                            MaterialTheme.colorScheme.outlineVariant,
                                                            RoundedCornerShape(12.dp),
                                                        ),
                                                ) {
                                                    RoomRightPanelContent(showClose = true, visible = true)
                                                }
                                            }
                                        }
                                    } else {
                                        Box(
                                            modifier = Modifier
                                                .fillMaxSize()
                                                .padding(inner),
                                        ) {
                                            val isWebSpaceTabRoot = activeTab == "loregate" || activeTab.startsWith("orbit:") || activeTab == "collab:chat"
                                            RevealSidebarScaffold(
                                                isOpen = sidebarOpen,
                                                onOpenChange = { open ->
                                                    sidebarOpen = open
                                                    if (open) rightPanelOpen = false
                                                },
                                                underLayer = { SidebarContent(showClose = true) },
                                                topLayer = { ActiveSheetContent() },
                                                enableRightDrawer = rightPanelAvailable,
                                                isRightOpen = rightPanelOpen,
                                                onRightOpenChange = { open ->
                                                    rightPanelOpen = open
                                                    if (open) sidebarOpen = false
                                                },
                                                rightLayer = {
                                                    RoomRightPanelContent(
                                                        showClose = true,
                                                        visible = rightPanelOpen,
                                                    )
                                                },
                                                edgeSwipeOnly = isWebSpaceTabRoot,
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        AnimatedVisibility(
                            visible = searchOpen,
                            enter = fadeIn(),
                            exit = fadeOut(),
                        ) {
                            SidebarSearchDialog(
                                rooms = rooms,
                                runtimes = runtimes,
                                isDark = settings.isDark,
                                waitingCount = waitingCount,
                                onSearchMessages = { q -> vm.searchMessages(q) },
                                onExecute = { act -> executeSearch(act) },
                                onDismiss = { searchOpen = false },
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun sectionTitleForTab(tab: String): String = when (tab) {
    "models" -> "Models"
    "cookies" -> "Cookies"
    "access" -> "Access"
    "browser" -> "Browser"
    "waiting" -> "Needs you"
    "settings" -> "Settings"
    "loregate" -> "Anime"
    "collab:chat" -> "Room chats"
    "orbit:discover" -> "Discover"
    "orbit:chats" -> "Chats"
    "orbit:following" -> "Following"
    "orbit:library" -> "Library"
    "orbit:personas" -> "Personas"
    "orbit:options" -> "Orbit Settings"
    else -> tab.replaceFirstChar { it.uppercase() }
}

@Composable
private fun AtmosphericBackdrop(oled: Boolean, calm: Boolean, flatMonochrome: Boolean = false) {
    val bg = MaterialTheme.colorScheme.background
    if (flatMonochrome || oled || calm) {
        Box(modifier = Modifier.fillMaxSize().background(bg))
        return
    }
    val p = MaterialTheme.colorScheme.primary
    val t = MaterialTheme.colorScheme.tertiary
    Canvas(modifier = Modifier.fillMaxSize()) {
        drawRect(color = bg)
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(p.copy(alpha = 0.14f), Color.Transparent),
                center = Offset(size.width * 0.12f, size.height * 0.08f),
                radius = size.width * 0.9f,
            ),
            radius = size.width * 0.9f,
            center = Offset(size.width * 0.12f, size.height * 0.08f),
        )
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(t.copy(alpha = 0.09f), Color.Transparent),
                center = Offset(size.width * 0.92f, size.height * 0.82f),
                radius = size.width * 0.78f,
            ),
            radius = size.width * 0.78f,
            center = Offset(size.width * 0.92f, size.height * 0.82f),
        )
    }
}
