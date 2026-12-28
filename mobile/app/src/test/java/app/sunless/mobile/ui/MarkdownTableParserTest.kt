package app.sunless.mobile.ui

import androidx.compose.ui.text.style.TextAlign
import app.sunless.mobile.ui.components.MdBlock
import app.sunless.mobile.ui.components.isTableDelimiterRow
import app.sunless.mobile.ui.components.parseMarkdownBlocks
import app.sunless.mobile.ui.components.splitTableRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownTableParserTest {

    @Test
    fun splitTableRowStripsOuterPipesAndTrims() {
        assertEquals(listOf("Item", "Size"), splitTableRow("| Item | Size |"))
        assertEquals(listOf("Item", "Size"), splitTableRow("Item | Size"))
        assertEquals(listOf("A", "B", "C"), splitTableRow("|  A  |  B  |  C  |"))
    }

    @Test
    fun isTableDelimiterRowValidatesGfmDelimiters() {
        assertTrue(isTableDelimiterRow("|---|---:|"))
        assertTrue(isTableDelimiterRow("| :--- | :---: | ---: |"))
        assertTrue(isTableDelimiterRow("---|---"))
        assertFalse(isTableDelimiterRow("| Item | Size |"))
        assertFalse(isTableDelimiterRow("just some text"))
        assertFalse(isTableDelimiterRow("| --- | not-a-delim |"))
    }

    @Test
    fun parsesFullGfmTableWithAlignments() {
        val markdown = """
            Here is a summary:

            | Item | Size | Status |
            | :--- | :---: | ---: |
            | Download | 1.5 GB | Done |
            | DCIM | 68 MB | Pending |

            Footer text after table.
        """.trimIndent()

        val blocks = parseMarkdownBlocks(markdown)
        assertEquals(3, blocks.size)
        assertTrue(blocks[0] is MdBlock.Paragraph)
        assertTrue(blocks[1] is MdBlock.Table)
        assertTrue(blocks[2] is MdBlock.Paragraph)

        val table = blocks[1] as MdBlock.Table
        assertEquals(listOf("Item", "Size", "Status"), table.headers)
        assertEquals(listOf(TextAlign.Start, TextAlign.Center, TextAlign.End), table.alignments)
        assertEquals(2, table.rows.size)
        assertEquals(listOf("Download", "1.5 GB", "Done"), table.rows[0])
        assertEquals(listOf("DCIM", "68 MB", "Pending"), table.rows[1])
    }

    @Test
    fun parsesScreenshotTableCleanly() {
        val markdown = """
            Here’s the size of each item in the phone storage root, sorted smallest to largest. Sizes are approximate, in **KiB** (1 MiB ≈ 1,024 KiB).

            | Item | Size |
            |---|---:|
            | Amp | 4 KiB |
            | MEGA | 4 KiB |
            | Notifications | 4 KiB |
            | Download | 1,527,403 KiB |
            | Audiobooks | 2,078,027 KiB |

            These are disk-usage totals for the visible root items.
        """.trimIndent()

        val blocks = parseMarkdownBlocks(markdown)
        assertEquals(3, blocks.size)
        assertTrue(blocks[0] is MdBlock.Paragraph)
        assertTrue(blocks[1] is MdBlock.Table)
        assertTrue(blocks[2] is MdBlock.Paragraph)

        val table = blocks[1] as MdBlock.Table
        assertEquals(listOf("Item", "Size"), table.headers)
        assertEquals(listOf(TextAlign.Start, TextAlign.End), table.alignments)
        assertEquals(5, table.rows.size)
        assertEquals(listOf("Amp", "4 KiB"), table.rows[0])
        assertEquals(listOf("Audiobooks", "2,078,027 KiB"), table.rows[4])
    }
}
