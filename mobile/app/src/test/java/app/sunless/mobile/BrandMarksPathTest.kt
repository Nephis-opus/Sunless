package app.sunless.mobile

import androidx.compose.ui.graphics.vector.PathNode
import androidx.compose.ui.graphics.vector.PathParser
import app.sunless.mobile.ui.components.BrandData
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.max
import kotlin.math.min

class BrandMarksPathTest {

    private fun traceNodeEndpointBounds(nodes: List<PathNode>): FloatArray {
        var x = 0f
        var y = 0f
        var sx = 0f
        var sy = 0f
        var minX = Float.POSITIVE_INFINITY
        var minY = Float.POSITIVE_INFINITY
        var maxX = Float.NEGATIVE_INFINITY
        var maxY = Float.NEGATIVE_INFINITY
        fun record(px: Float, py: Float) {
            minX = min(minX, px)
            minY = min(minY, py)
            maxX = max(maxX, px)
            maxY = max(maxY, py)
        }
        for (n in nodes) {
            when (n) {
                is PathNode.MoveTo -> { x = n.x; y = n.y; sx = x; sy = y; record(x, y) }
                is PathNode.RelativeMoveTo -> { x += n.dx; y += n.dy; sx = x; sy = y; record(x, y) }
                is PathNode.LineTo -> { x = n.x; y = n.y; record(x, y) }
                is PathNode.RelativeLineTo -> { x += n.dx; y += n.dy; record(x, y) }
                is PathNode.HorizontalTo -> { x = n.x; record(x, y) }
                is PathNode.RelativeHorizontalTo -> { x += n.dx; record(x, y) }
                is PathNode.VerticalTo -> { y = n.y; record(x, y) }
                is PathNode.RelativeVerticalTo -> { y += n.dy; record(x, y) }
                is PathNode.CurveTo -> { x = n.x3; y = n.y3; record(x, y) }
                is PathNode.RelativeCurveTo -> { x += n.dx3; y += n.dy3; record(x, y) }
                is PathNode.ReflectiveCurveTo -> { x = n.x2; y = n.y2; record(x, y) }
                is PathNode.RelativeReflectiveCurveTo -> { x += n.dx2; y += n.dy2; record(x, y) }
                is PathNode.QuadTo -> { x = n.x2; y = n.y2; record(x, y) }
                is PathNode.RelativeQuadTo -> { x += n.dx2; y += n.dy2; record(x, y) }
                is PathNode.ReflectiveQuadTo -> { x = n.x; y = n.y; record(x, y) }
                is PathNode.RelativeReflectiveQuadTo -> { x += n.dx; y += n.dy; record(x, y) }
                is PathNode.ArcTo -> { x = n.arcStartX; y = n.arcStartY; record(x, y) }
                is PathNode.RelativeArcTo -> { x += n.arcStartDx; y += n.arcStartDy; record(x, y) }
                PathNode.Close -> { x = sx; y = sy }
            }
        }
        return floatArrayOf(minX, minY, maxX, maxY)
    }

    @Test
    fun allBrandGlyphPathsNormalizeAndFitWithin24x24ViewBox() {
        val all = BrandData.allGlyphPaths()
        assertTrue("expected >=30 brand glyphs", all.size >= 30)
        assertEquals(30, BrandData.connectorLogos.size)
        for (spec in BrandData.connectorLogos) {
            assertTrue("missing glyph for connector logo ${spec.id}", all.containsKey(spec.id))
        }

        for ((id, layers) in all) {
            layers.forEachIndexed { idx, raw ->
                val normalized = BrandData.normalizeSvgPath(raw)
                val nodes = PathParser().parsePathString(normalized).toNodes()
                assertTrue("$id[$idx] parsed empty nodes", nodes.isNotEmpty())

                val b = traceNodeEndpointBounds(nodes)
                assertTrue(
                    "$id[$idx] collapsed bounds: ${b.contentToString()}",
                    (b[2] - b[0]) > 1f && (b[3] - b[1]) > 1f,
                )
                assertTrue(
                    "$id[$idx] overflows 24x24 viewBox: ${b.contentToString()}",
                    b[0] >= -0.25f && b[1] >= -0.25f && b[2] <= 24.25f && b[3] <= 24.25f,
                )
            }
        }
    }

    @Test
    fun geminiStarExpandsAllArcsSymmetricallyWithinViewBox() {
        val raw = BrandData.allGlyphPaths().getValue("gemini").first()
        val normalized = BrandData.normalizeSvgPath(raw)
        val nodes = PathParser().parsePathString(normalized).toNodes()

        val arcs = nodes.filterIsInstance<PathNode.RelativeArcTo>()
        assertTrue("expected 13 relative arcs in Gemini star, got ${arcs.size}", arcs.size == 13)

        val b = traceNodeEndpointBounds(nodes)
        assertTrue("Gemini minX=${b[0]} expected near 0.9..1.5", b[0] in 0.8f..1.6f)
        assertTrue("Gemini minY=${b[1]} expected near 0.9..1.5", b[1] in 0.8f..1.6f)
        assertTrue("Gemini maxX=${b[2]} expected near 22.5..23.2", b[2] in 22.5f..23.2f)
        assertTrue("Gemini maxY=${b[3]} expected near 22.5..23.2", b[3] in 22.5f..23.2f)
    }

    @Test
    fun openRouterNormalizesBothOuterAndInnerHoleRings() {
        val raw = BrandData.allGlyphPaths().getValue("openrouter").first()
        val normalized = BrandData.normalizeSvgPath(raw)
        val nodes = PathParser().parsePathString(normalized).toNodes()
        val arcs = nodes.filterIsInstance<PathNode.RelativeArcTo>()
        assertTrue("expected 4 relative arcs in OpenRouter ring+cutout, got ${arcs.size}", arcs.size == 4)
        assertTrue("final arc dy should close -10.175", kotlin.math.abs(arcs.last().arcStartDy + 10.175f) < 0.01f)
    }

    @Test
    fun hysailsSailPathsStayWithinCanvasBounds() {
        BrandData.hysailsSailPaths.forEachIndexed { idx, d ->
            val nodes = PathParser().parsePathString(BrandData.normalizeSvgPath(d)).toNodes()
            val b = traceNodeEndpointBounds(nodes)
            assertTrue("sail[$idx] collapsed: ${b.contentToString()}", (b[2] - b[0]) > 10f && (b[3] - b[1]) > 10f)
            assertTrue(
                "sail[$idx] out of expected viewBox: ${b.contentToString()}",
                b[0] >= 200f && b[1] >= 200f && b[2] <= 822f && b[3] <= 822f,
            )
        }
    }
}
