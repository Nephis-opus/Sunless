package app.sunless.mobile.engine

import org.json.JSONArray
import org.json.JSONObject

data class A2UIActionSpec(
    val kind: String = "agent", // "agent" | "app"
    val id: String,
    val label: String? = null,
    val includeState: Boolean = true,
    val payload: Map<String, Any?> = emptyMap(),
    val href: String? = null,
    val copyText: String? = null,
)

data class A2UIOption(
    val label: String,
    val value: String,
    val description: String? = null,
)

data class A2UITabSpec(
    val id: String,
    val label: String,
    val child: String,
)

data class A2UICheckItem(
    val id: String,
    val label: String,
    val checked: Boolean = false,
    val bind: String? = null,
    val meta: String? = null,
)

data class A2UIComponent(
    val id: String,
    val type: String,
    val children: List<String> = emptyList(),
    val title: String? = null,
    val subtitle: String? = null,
    val direction: String = "col",
    val gap: Int = 10,
    val cols: Int = 2,
    val tabs: List<A2UITabSpec> = emptyList(),
    val text: String? = null,
    val variant: String? = null,
    val label: String? = null,
    val value: Any? = null,
    val delta: String? = null,
    val min: Double = 0.0,
    val max: Double = 100.0,
    val step: Double = 1.0,
    val unit: String? = null,
    val items: List<A2UICheckItem> = emptyList(),
    val headers: List<String> = emptyList(),
    val rows: List<List<String>> = emptyList(),
    val before: String? = null,
    val after: String? = null,
    val lang: String? = null,
    val code: String? = null,
    val bind: String? = null,
    val placeholder: String? = null,
    val required: Boolean = false,
    val rowsCount: Int = 3,
    val multiple: Boolean = false,
    val options: List<A2UIOption> = emptyList(),
    val action: A2UIActionSpec? = null,
    val primary: Boolean = false,
    val disabled: Boolean = false,
)

data class A2UISurfaceModel(
    val surfaceId: String = "surface",
    val root: String = "",
    val title: String? = null,
    val subtitle: String? = null,
    val badge: String? = null,
    val components: Map<String, A2UIComponent> = emptyMap(),
    val dataModel: Map<String, Any?> = emptyMap(),
    val ready: Boolean = false,
    val error: String? = null,
)

object A2UIParser {
    const val MAX_COMPONENTS = 120
    const val MAX_DEPTH = 12

    val PROMPT_SPEC: String = listOf(
        "Interactive UI (Google A2UI):",
        "- Write simple answers, explanations, and casual chat in plain markdown.",
        "- NEVER ask 2+ clarifying questions as a plain bulleted text list when the user can tap instead. Whenever you need preferences/configuration from the user, are proposing options to choose from, showing a structured comparison, or asking confirmation before a major action, proactively emit a fenced ```a2ui block using JSONL (one JSON object per line):",
        "  Line 1: {\"surfaceUpdate\":{\"surfaceId\":\"id\",\"root\":\"root\",\"title\":\"Title\",\"components\":[...]}}",
        "  Line 2: {\"dataModelUpdate\":{\"surfaceId\":\"id\",\"path\":\"/\",\"contents\":{...initial values...}}}",
        "- Allowed component types (each has unique \"id\" and \"type\"):",
        "  Layout: Card (title, children), Stack (direction:\"row\"|\"col\", gap, children), Grid (cols:2, children), Tabs (tabs:[{id,label,child}]), Divider.",
        "  Display: Text (text, variant:\"title\"|\"body\"|\"caption\"|\"mono\"), Badge (label), Metric (label, value, delta), Progress (label, value, max), Checklist (items:[{label,checked,bind}]), Table (headers, rows), Diff (before, after), Code (lang, code), Callout (variant:\"info\"|\"warn\"|\"tip\", text).",
        "  Inputs (bind via JSON pointer e.g. \"/tone\"): TextInput (label, bind, placeholder, required), TextArea (label, bind, placeholder, rowsCount), Select (label, bind, options:[{label,value}]), ChoicePills (label, bind, multiple, options:[{label,value}]), Toggle (label, bind), Slider (label, bind, min, max, step, unit), TagInput (label, bind, placeholder).",
        "  Actions: ActionBar (children), Button (label, variant:\"primary\"|\"ghost\"|\"danger\", primary, action:{kind:\"agent\"|\"app\", id, label, includeState:true}).",
        "- Keep mobile surfaces compact, scannable, and minimal — avoid verbose subtitles.",
    ).joinToString("\n")

    fun sanitizeUrl(raw: String?): String? {
        val s = raw?.trim() ?: return null
        return if (s.startsWith("https://", ignoreCase = true) || s.startsWith("http://", ignoreCase = true)) s else null
    }

    fun getPointer(obj: Map<String, Any?>, pointer: String?): Any? {
        if (pointer.isNullOrBlank()) return null
        val clean = pointer.trimStart('/')
        if (clean.isEmpty()) return obj
        val parts = clean.split('/')
        var cur: Any? = obj
        for (p in parts) {
            if (cur !is Map<*, *>) return null
            cur = cur[p]
        }
        return cur
    }

    @Suppress("UNCHECKED_CAST")
    fun setPointer(obj: Map<String, Any?>, pointer: String, value: Any?): Map<String, Any?> {
        val clean = pointer.trimStart('/')
        if (clean.isEmpty()) {
            return (value as? Map<String, Any?>)?.toMap() ?: obj
        }
        val parts = clean.split('/')
        fun update(cur: Map<String, Any?>, idx: Int): Map<String, Any?> {
            val key = parts[idx]
            val next = cur.toMutableMap()
            if (idx == parts.lastIndex) {
                next[key] = value
            } else {
                val child = (cur[key] as? Map<String, Any?>) ?: emptyMap()
                next[key] = update(child, idx + 1)
            }
            return next
        }
        return update(obj, 0)
    }

    private fun jsonToKotlin(v: Any?): Any? = when (v) {
        null, JSONObject.NULL -> null
        is JSONObject -> {
            val map = LinkedHashMap<String, Any?>()
            val it = v.keys()
            while (it.hasNext()) {
                val k = it.next()
                map[k] = jsonToKotlin(v.opt(k))
            }
            map
        }
        is JSONArray -> {
            val list = ArrayList<Any?>(v.length())
            for (i in 0 until v.length()) list.add(jsonToKotlin(v.opt(i)))
            list
        }
        else -> v
    }

    private fun tryParseJson(raw: String): Any? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        val repaired = trimmed.replace(Regex(",\\s*([}\\]])"), "$1")
        return try {
            if (repaired.startsWith("[")) JSONArray(repaired) else JSONObject(repaired)
        } catch (_: Throwable) {
            null
        }
    }

    private fun registerComponentTree(
        raw: JSONObject,
        out: LinkedHashMap<String, A2UIComponent>,
        autoPrefix: String = "c",
    ): String? {
        if (out.size >= MAX_COMPONENTS) return null
        var type = ""
        var props = raw
        val nestedComp = raw.optJSONObject("component")
        if (nestedComp != null) {
            val keys = nestedComp.keys()
            if (keys.hasNext()) {
                val k = keys.next()
                val inner = nestedComp.optJSONObject(k)
                if (inner != null) {
                    type = k
                    props = inner
                }
            }
        } else {
            type = raw.optString("type", "").trim()
        }
        if (type.isEmpty()) return null

        val id = raw.optString("id", "").trim().ifEmpty { "${autoPrefix}_${out.size + 1}" }

        // Support flat string[], nested inline component objects[], or { explicitList: [...] }
        val rawChildren: JSONArray? = props.optJSONArray("children")
            ?: props.optJSONObject("children")?.optJSONArray("explicitList")
        val childIds = mutableListOf<String>()
        if (rawChildren != null) {
            for (i in 0 until rawChildren.length()) {
                val item = rawChildren.opt(i)
                when (item) {
                    is String -> if (item.isNotBlank()) childIds.add(item.trim())
                    is JSONObject -> {
                        val nestedId = registerComponentTree(item, out, "${id}_$i")
                        if (nestedId != null) childIds.add(nestedId)
                    }
                }
            }
        }

        val tabs = mutableListOf<A2UITabSpec>()
        val rawTabs = props.optJSONArray("tabs")
        if (rawTabs != null) {
            for (i in 0 until rawTabs.length()) {
                val t = rawTabs.optJSONObject(i) ?: continue
                val tid = t.optString("id", "").trim().ifEmpty { "${id}_tab_$i" }
                val tlbl = t.optString("label", "Tab ${i + 1}")
                val childRef = when (val ch = t.opt("child")) {
                    is String -> ch.trim()
                    is JSONObject -> registerComponentTree(ch, out, "${tid}_body") ?: ""
                    else -> ""
                }
                if (childRef.isNotEmpty()) tabs.add(A2UITabSpec(tid, tlbl, childRef))
            }
        }

        val options = mutableListOf<A2UIOption>()
        val rawOpts = props.optJSONArray("options")
        if (rawOpts != null) {
            for (i in 0 until rawOpts.length()) {
                val o = rawOpts.optJSONObject(i) ?: continue
                val lbl = o.optString("label", "")
                val value = o.optString("value", lbl)
                val desc = o.optString("description", "").ifBlank { null }
                if (lbl.isNotBlank() || value.isNotBlank()) options.add(A2UIOption(lbl.ifBlank { value }, value, desc))
            }
        }

        val items = mutableListOf<A2UICheckItem>()
        val rawItems = props.optJSONArray("items")
        if (rawItems != null) {
            for (i in 0 until rawItems.length()) {
                val it = rawItems.optJSONObject(i) ?: continue
                items.add(
                    A2UICheckItem(
                        id = it.optString("id", "${id}_it_$i"),
                        label = it.optString("label", ""),
                        checked = it.optBoolean("checked", false),
                        bind = it.optString("bind", "").ifBlank { null },
                        meta = it.optString("meta", "").ifBlank { null },
                    ),
                )
            }
        }

        val headers = mutableListOf<String>()
        props.optJSONArray("headers")?.let { arr ->
            for (i in 0 until arr.length()) headers.add(arr.optString(i, ""))
        }

        val rows = mutableListOf<List<String>>()
        props.optJSONArray("rows")?.let { arr ->
            for (i in 0 until arr.length()) {
                val r = arr.optJSONArray(i) ?: continue
                val row = mutableListOf<String>()
                for (j in 0 until r.length()) row.add(r.optString(j, ""))
                rows.add(row)
            }
        }

        val actionObj = props.optJSONObject("action")
        val action = actionObj?.let { a ->
            val aid = a.optString("id", "").trim()
            if (aid.isEmpty()) null
            else {
                @Suppress("UNCHECKED_CAST")
                val payloadMap = (jsonToKotlin(a.optJSONObject("payload")) as? Map<String, Any?>) ?: emptyMap()
                A2UIActionSpec(
                    kind = a.optString("kind", "agent").ifBlank { "agent" },
                    id = aid,
                    label = a.optString("label", "").ifBlank { null },
                    includeState = if (a.has("includeState")) a.optBoolean("includeState", true) else true,
                    payload = payloadMap,
                    href = a.optString("href", "").ifBlank { null },
                    copyText = a.optString("copyText", "").ifBlank { null },
                )
            }
        }

        val comp = A2UIComponent(
            id = id,
            type = type,
            children = childIds,
            title = props.optString("title", "").ifBlank { null },
            subtitle = props.optString("subtitle", "").ifBlank { null },
            direction = props.optString("direction", "col").ifBlank { "col" },
            gap = props.optInt("gap", 10),
            cols = props.optInt("cols", 2).coerceIn(1, 3),
            tabs = tabs,
            text = props.optString("text", "").ifBlank { null },
            variant = props.optString("variant", "").ifBlank { null },
            label = props.optString("label", "").ifBlank { null },
            value = if (props.has("value")) jsonToKotlin(props.opt("value")) else null,
            delta = props.optString("delta", "").ifBlank { null },
            min = props.optDouble("min", 0.0),
            max = props.optDouble("max", 100.0),
            step = props.optDouble("step", 1.0).coerceAtLeast(0.01),
            unit = props.optString("unit", "").ifBlank { null },
            items = items,
            headers = headers,
            rows = rows,
            before = props.optString("before", "").ifBlank { null },
            after = props.optString("after", "").ifBlank { null },
            lang = props.optString("lang", "").ifBlank { null },
            code = props.optString("code", "").ifBlank { null },
            bind = props.optString("bind", "").ifBlank { null },
            placeholder = props.optString("placeholder", "").ifBlank { null },
            required = props.optBoolean("required", false),
            rowsCount = props.optInt("rowsCount", 3).coerceIn(1, 8),
            multiple = props.optBoolean("multiple", false),
            options = options,
            action = action,
            primary = props.optBoolean("primary", false),
            disabled = props.optBoolean("disabled", false),
        )
        out[id] = comp
        return id
    }

    fun parse(raw: String, isStreaming: Boolean = false): A2UISurfaceModel {
        val text = raw.trim()
        if (text.isEmpty()) return A2UISurfaceModel()

        var surfaceId = "surface"
        var root = ""
        var title: String? = null
        var subtitle: String? = null
        var badge: String? = null
        val components = LinkedHashMap<String, A2UIComponent>()
        var dataModel: Map<String, Any?> = emptyMap()

        fun applyObj(obj: JSONObject) {
            val su = obj.optJSONObject("surfaceUpdate")
                ?: obj.optJSONObject("updateComponents")
                ?: if (obj.has("components")) obj else null
            if (su != null) {
                su.optString("surfaceId", "").trim().takeIf { it.isNotEmpty() }?.let { surfaceId = it }
                su.optString("root", "").trim().takeIf { it.isNotEmpty() }?.let { root = it }
                su.optString("title", "").takeIf { it.isNotBlank() }?.let { title = it }
                su.optString("subtitle", "").takeIf { it.isNotBlank() }?.let { subtitle = it }
                su.optString("badge", "").takeIf { it.isNotBlank() }?.let { badge = it }
                val comps = su.optJSONArray("components")
                if (comps != null) {
                    for (i in 0 until comps.length()) {
                        if (components.size >= MAX_COMPONENTS) break
                        val c = comps.optJSONObject(i) ?: continue
                        val regId = registerComponentTree(c, components)
                        if (regId != null && root.isEmpty()) root = regId
                    }
                }
            }
            val dm = obj.optJSONObject("dataModelUpdate")
                ?: obj.optJSONObject("updateDataModel")
            if (dm != null) {
                val path = dm.optString("path", "/")
                val contents = dm.opt("contents") ?: dm.opt("value") ?: dm.opt("data")
                if (contents != null) {
                    dataModel = setPointer(dataModel, path, jsonToKotlin(contents))
                }
            } else if (obj.optJSONObject("data") != null) {
                dataModel = setPointer(dataModel, "/", jsonToKotlin(obj.optJSONObject("data")))
            }
        }

        val whole = tryParseJson(text)
        if (whole is JSONObject) {
            applyObj(whole)
        } else if (whole is JSONArray) {
            for (i in 0 until whole.length()) {
                whole.optJSONObject(i)?.let { applyObj(it) }
            }
        } else {
            for (line in text.lines()) {
                val parsed = tryParseJson(line)
                if (parsed is JSONObject) applyObj(parsed)
            }
        }

        val ready = components.isNotEmpty()
        return A2UISurfaceModel(
            surfaceId = surfaceId,
            root = root,
            title = title,
            subtitle = subtitle,
            badge = badge,
            components = components,
            dataModel = dataModel,
            ready = ready,
            error = if (!ready && !isStreaming) "Could not parse A2UI payload." else null,
        )
    }

    fun toMarkdown(model: A2UISurfaceModel, data: Map<String, Any?>, actionLabel: String? = null): String {
        val lines = mutableListOf<String>()
        if (!model.title.isNullOrBlank()) {
            lines.add("**${model.title}**" + if (!actionLabel.isNullOrBlank()) " — *$actionLabel*" else "")
        } else if (!actionLabel.isNullOrBlank()) {
            lines.add("**$actionLabel**")
        }
        for ((k, v) in data) {
            if (v == null || (v is String && v.isBlank())) continue
            val label = k.replace(Regex("[_-]+"), " ").replaceFirstChar { it.uppercase() }
            val formatted = when (v) {
                is List<*> -> v.filterNotNull().joinToString(", ").ifBlank { "None" }
                is Boolean -> if (v) "On" else "Off"
                else -> v.toString()
            }
            lines.add("- **$label:** $formatted")
        }
        return lines.joinToString("\n").ifBlank { actionLabel ?: "Submitted" }
    }
}
