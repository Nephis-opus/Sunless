package app.sunless.mobile.engine

import android.content.ContextWrapper
import app.sunless.mobile.data.Access
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class DeviceStorageTest {

    @get:Rule
    val temp = TemporaryFolder()

    @Test
    fun resolvePathHandlesRelativeAbsoluteAndTilde() {
        val root = File("/storage/emulated/0")
        assertEquals(root, DeviceStorage.resolvePath("", root))
        assertEquals(root, DeviceStorage.resolvePath(".", root))
        assertEquals(File("/storage/emulated/0/Download/notes.txt"), DeviceStorage.resolvePath("Download/notes.txt", root))
        assertEquals(File("/storage/emulated/0/Download/notes.txt"), DeviceStorage.resolvePath("/storage/emulated/0/Download/notes.txt", root))
        assertEquals(File("/storage/emulated/0/code/repo"), DeviceStorage.resolvePath("~/code/repo", root))
    }

    @Test
    fun fileOperationsWorkDirectlyOnDisk() {
        val root = temp.root
        val writeRes = DeviceStorage.writeFileText("docs/plan.md", "# My Plan\nLine 2\nLine 3", root)
        assertTrue(writeRes.isSuccess)
        val target = File(root, "docs/plan.md")
        assertTrue(target.exists())

        val readFull = DeviceStorage.readFileText("docs/plan.md", root = root).getOrThrow()
        assertTrue(readFull.contains("My Plan"))

        val readSlice = DeviceStorage.readFileText("docs/plan.md", startLine = 2, endLine = 3, root = root).getOrThrow()
        assertEquals("2: Line 2\n3: Line 3", readSlice)

        val list = DeviceStorage.listDirectory("docs", root = root).getOrThrow()
        assertEquals(1, list.size)
        assertEquals("plan.md", list.first().name)

        val search = DeviceStorage.searchFiles("", "Plan", root = root).getOrThrow()
        assertTrue(search.contains("docs/plan.md"))

        val rename = DeviceStorage.renameFile("docs/plan.md", "plan_final.md", root = root)
        assertTrue(rename.isSuccess)
        assertFalse(File(root, "docs/plan.md").exists())
        assertTrue(File(root, "docs/plan_final.md").exists())

        val delete = DeviceStorage.deleteFile("docs/plan_final.md", root = root)
        assertTrue(delete.isSuccess)
        assertFalse(File(root, "docs/plan_final.md").exists())
    }

    @Test
    fun deniedWithoutAllFilesAccessInFullMode() = runBlocking {
        val fakeCtx = ContextWrapper(null)
        val out = AndroidTools.runTool(
            context = fakeCtx,
            name = "list_files",
            args = buildJsonObject {},
            access = Access.FULL,
            workspaceUri = null,
            onRemember = { _, _ -> },
            onAskCrewmate = { _, _ -> "" },
            onRequestApproval = { _, _, _ -> true },
        )
        assertTrue(out.content.contains("All files access"))
    }

    @Test
    fun appToolsOnlyExposedInFullPhoneAccessMode() = runBlocking {
        val fakeCtx = ContextWrapper(null)
        val fullNames = AndroidTools.schemasJson(
            hasWorkspace = true,
            hasCrew = false,
            fullPhoneAccess = true,
        ).map { it["name"]?.toString().orEmpty() }
        assertTrue(fullNames.any { it.contains("list_apps") })
        assertTrue(fullNames.any { it.contains("uninstall_app") })

        val normalNames = AndroidTools.schemasJson(
            hasWorkspace = true,
            hasCrew = false,
            fullPhoneAccess = false,
        ).map { it["name"]?.toString().orEmpty() }
        assertFalse(normalNames.any { it.contains("list_apps") })

        val denied = AndroidTools.runTool(
            context = fakeCtx,
            name = "list_apps",
            args = buildJsonObject {},
            access = Access.WORKSPACE,
            workspaceUri = null,
            onRemember = { _, _ -> },
            onAskCrewmate = { _, _ -> "" },
            onRequestApproval = { _, _, _ -> true },
        )
        assertTrue(denied.content.contains("Full access"))
    }
}
