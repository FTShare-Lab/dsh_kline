window.__ModuleLoader__.load({
	id: "@ftshare-lab/dsh-kline",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_dom_client = require("react-dom/client");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/client/conversation.ts
		/** Resolve one active conversation across the two public DSH session shapes. */
		function currentConversationId(snapshot) {
			if (typeof snapshot.current === "string" && snapshot.current.length > 0) return snapshot.current;
			const active = Object.entries(snapshot.byId ?? {}).filter(([, row]) => typeof row?.retainedBy?.mainView === "number" && row.retainedBy.mainView > 0).map(([id]) => id);
			return active.length === 1 ? active[0] : void 0;
		}
		function latestChartFromEvents(entries) {
			const calls = /* @__PURE__ */ new Map();
			const nodes = [];
			for (const entry of entries) {
				if (entry.type !== "event") continue;
				const event = entry.event;
				const data = event?.data;
				if (event?.type === "tool/call" && typeof data?.callId === "string") calls.set(data.callId, {
					name: data.name,
					time: event.time
				});
				else if (event?.type === "tool/code-dispatch-start" && typeof data?.subCallId === "string") calls.set(data.subCallId, {
					name: data.name,
					time: event.time
				});
			}
			for (const entry of entries) {
				if (entry.type !== "event") continue;
				const event = entry.event;
				const data = event?.data;
				if (event?.type === "tool/result") {
					const message = data?.message;
					if (message?.role === "tool" && typeof message.toolCallId === "string") {
						const call = calls.get(message.toolCallId);
						if (call) nodes.push({
							kind: "tool-result",
							call,
							callTime: call.time,
							content: message.content,
							isError: message.isError || !!data.error
						});
						continue;
					}
					for (const block of data?.message?.content ?? []) {
						if (block?.type !== "tool-result") continue;
						const call = calls.get(block.toolCallId);
						if (!call) continue;
						nodes.push({
							kind: "tool-result",
							call,
							callTime: call.time,
							content: block.content,
							isError: block.isError || !!data.error
						});
					}
				} else if (event?.type === "tool/code-dispatch") {
					const call = calls.get(data?.subCallId);
					if (!call || call.name !== data.name) continue;
					nodes.push({
						kind: "tool-result",
						call,
						callTime: call.time,
						content: data.content,
						isError: data.isError
					});
				}
			}
			return latestChart(nodes);
		}
		function latestChart(nodes) {
			let latest;
			const visit = (node) => {
				for (const child of node.subCalls ?? []) visit(child);
				if (node.kind !== "tool-result" || node.isError) return;
				if (!/^mcp__dsh[_-]kline__(?:analyze_kline(?:_rows)?|(?:create|update|delete)_(?:(?:horizontal|trend)_line|channel|rectangle))(?:_[a-f0-9]+)?$/.test(node.call?.name ?? "")) return;
				const match = JSON.stringify(node.content ?? []).match(/chart_session(?:\\?"\s*:\s*\\?"|=)([A-Za-z0-9_-]{32})/);
				if (!match) return;
				const order = Number(node.callTime ?? node.time ?? node.seq ?? 0);
				if (!latest || order >= latest.order) latest = {
					session: match[1],
					order
				};
			};
			for (const node of nodes) visit(node);
			return latest;
		}
		//#endregion
		//#region src/client/horizontal-lines.ts
		/** Merge a drawing-only result into its owning view, preserving candles and toggles. */
		const AI_DRAWING_COMMANDS = /* @__PURE__ */ new Set([
			"DRAW_HORIZONTAL_LINE",
			"DRAW_AGENT_TREND_LINE",
			"DRAW_AGENT_CHANNEL",
			"DRAW_AGENT_RECTANGLE",
			"DRAW_AGENT_FIBONACCI",
			"DRAW_AGENT_POLYLINE",
			"DRAW_AGENT_ANNOTATION"
		]);
		function mergeHorizontalLineSnapshot(payload, saved) {
			if (payload?.drawing_guard || payload?.view_source_guard || !payload?.drawing_only || saved?.session !== payload.drawing_parent_session || saved?.payload?.symbol !== payload.symbol || saved?.payload?.interval !== payload.interval || !Array.isArray(saved?.payload?.chartCommands)) return void 0;
			const { _live_chart_session, _live_application_pending, ...savedPayload } = saved.payload;
			return {
				...savedPayload,
				drawing_only: true,
				drawing_parent_session: payload.drawing_parent_session,
				indicators_explicit: false,
				chartCommands: [...saved.payload.chartCommands.filter((command) => !AI_DRAWING_COMMANDS.has(command.type)), ...payload.chartCommands.filter((command) => AI_DRAWING_COMMANDS.has(command.type))]
			};
		}
		//#endregion
		//#region src/labeled-polyline.ts
		function sanitizePolylinePoints(raw) {
			if (!Array.isArray(raw) || raw.length < 2 || raw.length > 8) throw Error("invalid_polyline_points");
			const seen = /* @__PURE__ */ new Set();
			return raw.map((p, i) => {
				if (typeof p?.label !== "string" || !p.label.length || [...p.label].length > 16 || p.label !== p.label.trim() || /[\x00-\x1f]/.test(p.label) || seen.has(p.label) || !Number.isSafeInteger(p.time) || p.time <= 0 || typeof p.price !== "number" || !Number.isFinite(p.price) || p.price <= 0 || i > 0 && p.time <= raw[i - 1].time) throw Error("invalid_polyline_points");
				seen.add(p.label);
				return {
					label: p.label,
					time: p.time,
					price: p.price
				};
			});
		}
		function polylineOverlayPoints(command) {
			return sanitizePolylinePoints(command.points).map((p) => ({
				timestamp: p.time * 1e3,
				value: p.price
			}));
		}
		//#endregion
		//#region src/chart-annotations.ts
		/** Canonical AI-owned text, numeric and icon annotations anchored to exact chart bars. */
		const CHART_ANNOTATION_ICONS = [
			"arrow_up",
			"arrow_down",
			"diamond"
		];
		function sanitizeChartAnnotation(raw) {
			if (raw?.type !== "DRAW_AGENT_ANNOTATION" || ![
				"text_annotation",
				"number_annotation",
				"icon_annotation"
			].includes(raw.kind) || typeof raw.id !== "string" || !raw.id || raw.id.length > 128 || !Number.isSafeInteger(raw.time) || raw.time <= 0 || typeof raw.price !== "number" || !Number.isFinite(raw.price) || raw.price <= 0 || ![
				"info",
				"warning",
				"success",
				"danger"
			].includes(raw.color ?? "info") || typeof (raw.interval ?? "day") !== "string") throw Error("invalid_chart_annotation");
			const result = {
				type: raw.type,
				kind: raw.kind,
				id: raw.id,
				interval: raw.interval,
				label: raw.label ?? "",
				color: raw.color ?? "info",
				time: raw.time,
				price: raw.price
			};
			if (typeof result.label !== "string" || result.label.length > 48 || /[\x00-\x1f]/.test(result.label)) throw Error("invalid_chart_annotation");
			if (raw.kind === "text_annotation") {
				if (typeof raw.text !== "string" || !raw.text.trim() || raw.text.trim().length > 120 || /[\x00-\x1f]/.test(raw.text)) throw Error("invalid_chart_annotation");
				result.text = raw.text.trim();
			} else if (raw.kind === "number_annotation") {
				if (typeof raw.value !== "number" || !Number.isFinite(raw.value)) throw Error("invalid_chart_annotation");
				result.value = raw.value;
			} else {
				if (!CHART_ANNOTATION_ICONS.includes(raw.icon)) throw Error("invalid_chart_annotation");
				result.icon = raw.icon;
			}
			return result;
		}
		function chartAnnotationText(command) {
			const clean = sanitizeChartAnnotation(command);
			return clean.kind === "text_annotation" ? clean.text : clean.kind === "number_annotation" ? String(clean.value) : clean.icon;
		}
		//#endregion
		//#region src/price-series.ts
		function seriesObservation(raw) {
			return {
				series_hash: raw.series_hash,
				bar_count: raw.bar_count
			};
		}
		//#endregion
		//#region src/price-bands.ts
		function bandObservation(raw) {
			return {
				band_hash: raw.band_hash,
				bar_count: raw.bar_count
			};
		}
		//#endregion
		//#region src/price-sticks.ts
		function sticksObservation(raw) {
			return {
				sticks_hash: raw.sticks_hash,
				bar_count: raw.bar_count
			};
		}
		//#endregion
		//#region src/pattern-groups.ts
		function patternGroupObservation(raw) {
			return {
				geometry_hash: raw.geometry_hash,
				bar_count: raw.bar_count,
				rule_version: raw.rule_version,
				as_of: raw.as_of
			};
		}
		//#endregion
		//#region src/chart-observation.ts
		/** Canonical browser observations shared by the server and live view. */
		const TOKEN$1 = /^[A-Za-z0-9_-]{32}$/;
		function text(value, max = 128) {
			if (typeof value !== "string" || value.length > max || /[\x00-\x1f]/.test(value)) throw Error("invalid_context_text");
			return value;
		}
		function number(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) throw Error("invalid_context_number");
			return value;
		}
		function time(value) {
			const result = number(value);
			if (!Number.isSafeInteger(result) || result <= 0) throw Error("invalid_context_time");
			return result;
		}
		function point(value) {
			return {
				time: time(value?.time),
				price: number(value?.price)
			};
		}
		/** Describes browser input -> display only, never vendor-native history or edit authority. */
		function sanitizeDataProvenance(raw) {
			const intervals = [
				"minute",
				"day",
				"week",
				"month",
				"quarter",
				"year"
			];
			const ready = raw?.state === "ready";
			const source = ready && intervals.includes(raw.source_interval) ? raw.source_interval : null;
			const display = ready && intervals.includes(raw.interval) ? raw.interval : null;
			const input = ready ? raw.data_provenance : null;
			const provider = [
				"ftshare",
				"eastmoney_free",
				"tencent_free",
				"builtin_free",
				"external"
			].includes(input?.provider) ? input.provider : "unknown";
			let transformation = "unknown", aggregation = null;
			if (source && source === display && input?.transformation === "none") transformation = "none";
			if (source === "day" && [
				"week",
				"month",
				"quarter",
				"year"
			].includes(display) && input?.transformation === "local_aggregation") {
				const zone = input?.aggregation?.timezone;
				if (typeof zone === "string" && zone.length <= 64 && /^[A-Za-z_+-]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(zone)) try {
					new Intl.DateTimeFormat("en", { timeZone: zone });
					transformation = "local_aggregation";
					aggregation = {
						timezone: zone,
						bucket: display === "week" ? "calendar_week_monday" : "calendar_" + display,
						ohlcv: "first_open_max_high_min_low_last_close_sum_volume",
						timestamp: "last_source_bar",
						order: "aggregate_before_range_crop",
						completeness: "not_verified"
					};
				} catch {}
			}
			return {
				scope: "browser_input_to_display",
				provider,
				source_interval: source,
				display_interval: display,
				transformation,
				aggregation
			};
		}
		function sanitizeChartContext(raw) {
			if (!raw || ![
				"ready",
				"loading",
				"empty",
				"not_chart",
				"error"
			].includes(raw.state)) throw Error("invalid_context_state");
			const rows = raw.state === "ready" ? raw.candles : [];
			if (!Array.isArray(rows) || rows.length > 12e3) throw Error("invalid_context_rows");
			const candles = rows.map((row) => ({
				time: time(row.time),
				open: number(row.open),
				high: number(row.high),
				low: number(row.low),
				close: number(row.close),
				volume: number(row.volume)
			}));
			if (raw.state === "ready" && !candles.length) throw Error("invalid_context_rows");
			if (candles.some((r, i) => r.low <= 0 || r.low > Math.min(r.open, r.close) || r.high < Math.max(r.open, r.close) || r.volume < 0 || i > 0 && r.time <= candles[i - 1].time)) throw Error("invalid_context_rows");
			const visible = raw.visible_range;
			let viewport = {
				available: false,
				reason: "not_reported"
			};
			if (raw.state === "ready" && visible?.available === true) {
				const from = number(visible.index_from), to = number(visible.index_to_exclusive);
				if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > candles.length) throw Error("invalid_visible_range");
				viewport = {
					available: true,
					index_from: from,
					index_to_exclusive: to,
					count: to - from,
					start_time: candles[from]?.time ?? null,
					end_time: to > from ? candles[to - 1]?.time ?? null : null
				};
			}
			if (!Array.isArray(raw.drawings) || raw.drawings.length > 512) throw Error("invalid_context_drawings");
			const drawings = raw.state === "ready" ? raw.drawings.map((drawing) => {
				if (![
					"ai",
					"manual",
					"automatic"
				].includes(drawing.origin)) throw Error("invalid_context_drawing");
				const result = {
					id: text(drawing.id, 256),
					kind: text(drawing.kind, 64),
					origin: drawing.origin,
					name: text(drawing.name ?? "", 128),
					context_editable: false,
					edit_capability: drawing.origin === "ai" ? "source_snapshot_only" : "read_only"
				};
				if (typeof drawing.color === "string") result.color = text(drawing.color, 32);
				if (typeof drawing.interval === "string") result.interval = text(drawing.interval, 32);
				if (typeof drawing.price === "number") result.price = number(drawing.price);
				if (drawing.kind === "series_line") {
					if (typeof drawing.series_hash !== "string" || !/^[a-f0-9]{64}$/.test(drawing.series_hash) || !Number.isSafeInteger(drawing.bar_count) || drawing.bar_count < 1 || drawing.bar_count > 4e3) throw Error("invalid_context_series");
					Object.assign(result, seriesObservation(drawing));
				}
				if (drawing.kind === "price_band") {
					if (typeof drawing.band_hash !== "string" || !/^[a-f0-9]{64}$/.test(drawing.band_hash) || !Number.isSafeInteger(drawing.bar_count) || drawing.bar_count < 1 || drawing.bar_count > 4e3) throw Error("invalid_context_band");
					Object.assign(result, bandObservation(drawing));
				}
				if (drawing.kind === "price_sticks") {
					if (typeof drawing.sticks_hash !== "string" || !/^[a-f0-9]{64}$/.test(drawing.sticks_hash) || !Number.isSafeInteger(drawing.bar_count) || drawing.bar_count < 1 || drawing.bar_count > 4e3) throw Error("invalid_context_sticks");
					Object.assign(result, sticksObservation(drawing));
				}
				if (drawing.kind === "price_pattern" || drawing.kind === "nine_count") {
					if (typeof drawing.geometry_hash !== "string" || !/^[a-f0-9]{64}$/.test(drawing.geometry_hash) || !Number.isSafeInteger(drawing.bar_count) || drawing.bar_count < 0 || drawing.bar_count > 240 || !["price_patterns_v1", "nine_count_v1"].includes(drawing.rule_version)) throw Error("invalid_context_pattern_group");
					Object.assign(result, patternGroupObservation(drawing));
				}
				if (drawing.kind === "labeled_polyline") result.points = sanitizePolylinePoints(drawing.points);
				else if ([
					"text_annotation",
					"number_annotation",
					"icon_annotation"
				].includes(drawing.kind)) {
					const annotation = sanitizeChartAnnotation({
						type: "DRAW_AGENT_ANNOTATION",
						kind: drawing.kind,
						id: drawing.id,
						interval: drawing.interval,
						label: drawing.name,
						color: drawing.color,
						time: drawing.time,
						price: drawing.price,
						text: drawing.text,
						value: drawing.value,
						icon: drawing.icon
					});
					result.time = annotation.time;
					result.price = annotation.price;
					if (annotation.kind === "text_annotation") result.text = annotation.text;
					else if (annotation.kind === "number_annotation") result.value = annotation.value;
					else result.icon = annotation.icon;
				} else if (Array.isArray(drawing.points)) result.points = drawing.points.slice(0, 8).map(point);
				if (drawing.kind === "fibonacci_retracement") {
					if (!Array.isArray(drawing.ratios) || !Array.isArray(drawing.levels) || !drawing.ratios.length || drawing.ratios.length > 16 || drawing.levels.length !== drawing.ratios.length) throw Error("invalid_context_fibonacci");
					result.ratios = drawing.ratios.map((r, i) => {
						const value = number(r);
						if (value < 0 || value > 1 || i > 0 && value <= drawing.ratios[i - 1]) throw Error("invalid_context_fibonacci");
						return value;
					});
					result.levels = drawing.levels.map((p, i) => {
						if (number(p.ratio) !== result.ratios[i] || number(p.price) <= 0) throw Error("invalid_context_fibonacci");
						return {
							ratio: p.ratio,
							price: p.price
						};
					});
				}
				for (const key of ["start_time", "end_time"]) if (drawing[key] != null) result[key] = time(drawing[key]);
				for (const key of ["lower_price", "upper_price"]) if (drawing[key] != null) result[key] = number(drawing[key]);
				for (const key of ["show_fill", "show_midline"]) if (typeof drawing[key] === "boolean") result[key] = drawing[key];
				return result;
			}) : [];
			let selection = null;
			if (raw.state === "ready" && raw.selection) if (raw.selection.kind === "candle") selection = {
				kind: "candle",
				time: time(raw.selection.time)
			};
			else if (raw.selection.kind === "range") selection = {
				kind: "range",
				start_time: time(raw.selection.start_time),
				end_time: time(raw.selection.end_time)
			};
			else throw Error("invalid_context_selection");
			const snapshot = typeof raw.source_chart_session === "string" && TOKEN$1.test(raw.source_chart_session) ? raw.source_chart_session : null;
			const intervalValue = raw.interval_value ?? null;
			if (intervalValue !== null && (!Number.isSafeInteger(intervalValue) || intervalValue < 1 || intervalValue > 240)) throw Error("invalid_interval_value");
			return {
				schema_version: 1,
				state: raw.state,
				symbol: text(raw.symbol ?? "", 64),
				name: text(raw.name ?? "", 128),
				interval: text(raw.interval ?? "", 32),
				interval_value: intervalValue,
				interval_value_status: intervalValue === null ? "unknown" : "reported",
				source_interval: text(raw.source_interval ?? "", 32),
				ui_interval: text(raw.ui_interval ?? "", 32),
				display_volume_unit: text(raw.display_volume_unit ?? "", 32),
				range_key: text(raw.range_key ?? "", 32),
				adjust: text(raw.adjust ?? "", 32),
				active_page: text(raw.active_page ?? "", 32),
				source_chart_session: snapshot,
				source_snapshot_alignment: "not_verified",
				candles,
				visible_range: viewport,
				loaded_range: {
					count: candles.length,
					start_time: candles[0]?.time ?? null,
					end_time: candles.at(-1)?.time ?? null
				},
				drawings,
				selection,
				selection_status: selection ? "selected" : raw.selection_status === "not_supported" ? "not_supported" : "none",
				drawing_selection_supported: raw.drawing_selection_supported === true,
				selected_drawing_id: raw.drawing_selection_supported === true && drawings.some((d) => d.origin === "ai" && d.id === raw.selected_drawing_id) ? raw.selected_drawing_id : null,
				selected_drawing_status: raw.drawing_selection_supported === true ? drawings.some((d) => d.origin === "ai" && d.id === raw.selected_drawing_id) ? "selected" : "none" : "not_supported",
				indicators: Array.isArray(raw.indicators) ? raw.indicators.map((v) => text(v, 32)).slice(0, 16) : [],
				data_status: text(raw.data_status ?? "", 64),
				data_provenance: sanitizeDataProvenance(raw),
				render_verified: false,
				live_view_editable: false
			};
		}
		function observationKey(raw) {
			function ordered(value) {
				if (Array.isArray(value)) return value.map(ordered);
				if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])]));
				return value;
			}
			const state = sanitizeChartContext(raw);
			state.drawings.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
			return JSON.stringify(ordered(state));
		}
		/** Identity required for editing the current source, excluding transient UI state. */
		function drawingSourceKey(raw) {
			const state = sanitizeChartContext(raw);
			return JSON.stringify({
				state: state.state,
				symbol: state.symbol,
				interval: state.interval,
				interval_value: state.interval_value,
				source_interval: state.source_interval,
				adjust: state.adjust,
				source_chart_session: state.source_chart_session,
				candles: state.candles,
				data_provenance: state.data_provenance
			});
		}
		function drawingInventory(payload) {
			const kinds = {
				DRAW_HORIZONTAL_LINE: "horizontal_line",
				DRAW_AGENT_TREND_LINE: "trend_line",
				DRAW_AGENT_CHANNEL: "channel",
				DRAW_AGENT_RECTANGLE: "rectangle",
				DRAW_AGENT_FIBONACCI: "fibonacci_retracement",
				DRAW_AGENT_POLYLINE: "labeled_polyline",
				DRAW_AGENT_ANNOTATION: "annotation",
				DRAW_AGENT_SERIES_LINE: "series_line",
				DRAW_AGENT_PRICE_BAND: "price_band",
				DRAW_AGENT_PRICE_STICKS: "price_sticks",
				DRAW_AGENT_PRICE_PATTERN: "price_pattern",
				DRAW_AGENT_NINE_COUNT: "nine_count"
			};
			return (payload.chartCommands ?? []).filter((c) => kinds[c.type]).map((c) => {
				const d = {
					id: c.id,
					kind: kinds[c.type],
					origin: "ai",
					name: c.label ?? "",
					color: c.color ?? "info",
					interval: c.interval ?? payload.interval
				};
				if (c.type === "DRAW_HORIZONTAL_LINE") d.price = c.price;
				else if (c.type === "DRAW_AGENT_SERIES_LINE") Object.assign(d, seriesObservation(c));
				else if (c.type === "DRAW_AGENT_PRICE_BAND") Object.assign(d, bandObservation(c));
				else if (c.type === "DRAW_AGENT_PRICE_STICKS") Object.assign(d, sticksObservation(c));
				else if (c.type === "DRAW_AGENT_PRICE_PATTERN" || c.type === "DRAW_AGENT_NINE_COUNT") Object.assign(d, patternGroupObservation(c));
				else if (c.type === "DRAW_AGENT_ANNOTATION") {
					const annotation = sanitizeChartAnnotation(c);
					d.kind = annotation.kind;
					d.time = annotation.time;
					d.price = annotation.price;
					if (annotation.kind === "text_annotation") d.text = annotation.text;
					else if (annotation.kind === "number_annotation") d.value = annotation.value;
					else d.icon = annotation.icon;
				} else if (c.type === "DRAW_AGENT_RECTANGLE") for (const key of [
					"start_time",
					"end_time",
					"lower_price",
					"upper_price",
					"show_fill"
				]) d[key] = c[key];
				else if (c.type === "DRAW_AGENT_POLYLINE") d.points = c.points;
				else {
					d.points = [
						c.from,
						c.to,
						...c.parallel ? [c.parallel] : []
					];
					if (c.type === "DRAW_AGENT_CHANNEL") d.show_midline = c.show_midline;
					if (c.type === "DRAW_AGENT_FIBONACCI") {
						d.ratios = c.ratios;
						d.levels = c.levels;
					}
				}
				return d;
			});
		}
		//#endregion
		//#region src/fibonacci.ts
		/** Validate price-domain geometry and produce exact overlay points, never pixels. */
		function fibonacciOverlayPoints(c) {
			const validPoint = (p) => Number.isSafeInteger(p?.time) && p.time > 0 && typeof p.price === "number" && Number.isFinite(p.price) && p.price > 0;
			if (c?.geometry_basis !== "linear_price_retracement" || !validPoint(c.from) || !validPoint(c.to) || c.from.time >= c.to.time || c.from.price === c.to.price || !Array.isArray(c.ratios) || !c.ratios.length || c.ratios.length > 16 || !Array.isArray(c.levels) || c.levels.length !== c.ratios.length) throw Error("invalid_fibonacci_geometry");
			const points = [c.from, c.to].map((p) => ({
				timestamp: p.time * 1e3,
				value: p.price
			}));
			c.ratios.forEach((r, i) => {
				const level = c.levels[i], expected = c.to.price - r * (c.to.price - c.from.price);
				if (typeof r !== "number" || !Number.isFinite(r) || r < 0 || r > 1 || i > 0 && r <= c.ratios[i - 1] || level?.ratio !== r || typeof level.price !== "number" || !Number.isFinite(level.price) || level.price <= 0 || Math.abs(level.price - expected) > Math.max(1, Math.abs(expected)) * 1e-12) throw Error("invalid_fibonacci_geometry");
				points.push({
					timestamp: c.from.time * 1e3,
					value: level.price
				}, {
					timestamp: c.to.time * 1e3,
					value: level.price
				});
			});
			return points;
		}
		//#endregion
		//#region src/drawing-feedback.ts
		/** Object-API observations, not pixel verification or a trading conclusion. */
		const FEEDBACK_KINDS = [
			"horizontal_line",
			"trend_line",
			"channel",
			"rectangle",
			"fibonacci_retracement",
			"labeled_polyline",
			"text_annotation",
			"number_annotation",
			"icon_annotation",
			"series_line",
			"price_band",
			"price_sticks",
			"price_pattern",
			"nine_count"
		];
		const FEEDBACK_STATUSES = [
			"created",
			"hidden",
			"removed",
			"failed",
			"unknown"
		];
		const FEEDBACK_REASONS = [
			"overlay_registered",
			"period_mismatch",
			"anchors_not_loaded",
			"outside_time_viewport",
			"invalid_geometry",
			"overlay_missing",
			"overlay_mismatch",
			"overlay_api_unavailable",
			"overlay_lookup_failed",
			"snapshot_outside_loaded_history",
			"overlay_removed",
			"overlay_still_present",
			"context_not_ready",
			"application_rolled_back",
			"rollback_unknown",
			"creation_failed",
			"indicator_registered",
			"indicator_removed",
			"indicator_missing",
			"indicator_still_present",
			"indicator_api_unavailable"
		];
		const PHASES = [
			"current",
			"applied",
			"rolled_back",
			"rollback_unknown"
		];
		const STATUS_REASONS = {
			created: [
				"overlay_registered",
				"outside_time_viewport",
				"indicator_registered"
			],
			hidden: [
				"period_mismatch",
				"anchors_not_loaded",
				"snapshot_outside_loaded_history"
			],
			removed: ["overlay_removed", "indicator_removed"],
			failed: [
				"invalid_geometry",
				"overlay_missing",
				"overlay_mismatch",
				"overlay_still_present",
				"creation_failed",
				"indicator_missing",
				"indicator_still_present"
			],
			unknown: [
				"overlay_api_unavailable",
				"overlay_lookup_failed",
				"overlay_mismatch",
				"context_not_ready",
				"application_rolled_back",
				"rollback_unknown",
				"indicator_api_unavailable"
			]
		};
		function empty(status) {
			return {
				schema_version: 1,
				report_status: status,
				evidence_scope: "chart_object_api",
				geometry_visibility_basis: "browser_reported_plot_projection_excluding_labels",
				occlusion_verified: false,
				render_verified: false,
				pixel_verified: false,
				items: []
			};
		}
		function timeRangeOverlap(points, first, last) {
			if (!first || !last || !points.length) return null;
			const times = points.map((point) => point.timestamp / 1e3);
			return Math.max(...times) >= first && Math.min(...times) <= last;
		}
		const CANVAS_VISIBILITIES = [
			"unknown",
			"inside_plot",
			"partially_clipped",
			"outside_plot",
			"not_applicable"
		];
		function segmentInPlot(a, b, width, height) {
			let first = 0, last = 1;
			const dx = b.x - a.x, dy = b.y - a.y;
			for (const [p, q] of [
				[-dx, a.x],
				[dx, width - a.x],
				[-dy, a.y],
				[dy, height - a.y]
			]) {
				if (p === 0) {
					if (q < 0) return false;
					continue;
				}
				const ratio = q / p;
				if (p < 0) first = Math.max(first, ratio);
				else last = Math.min(last, ratio);
				if (first > last) return false;
			}
			return true;
		}
		/** Plot-coordinate geometry only: labels, DOM occlusion and pixels are not verified. */
		function projectedCanvasVisibility(kind, command, expected, chart) {
			if (![
				"horizontal_line",
				"trend_line",
				"channel",
				"rectangle",
				"fibonacci_retracement",
				"labeled_polyline"
			].includes(kind)) return "unknown";
			try {
				const bounds = chart.getDom("candle_pane", "main").getBoundingClientRect();
				const width = bounds.width, height = bounds.height;
				if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return "unknown";
				let source = expected.points;
				if (kind === "fibonacci_retracement") source = (command.levels || []).flatMap((level) => [{
					timestamp: command.from.time * 1e3,
					value: level.price
				}, {
					timestamp: command.to.time * 1e3,
					value: level.price
				}]);
				let points = chart.convertToPixel(source, {
					paneId: "candle_pane",
					absolute: false
				});
				if (!Array.isArray(points) || !points.length || points.length !== source.length || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return "unknown";
				let segments = [];
				let fillOverlap = false;
				if (kind === "horizontal_line") points = [{
					x: 0,
					y: points[0].y
				}, {
					x: width,
					y: points[0].y
				}];
				if (kind === "rectangle") {
					const [a, b] = points, left = Math.min(a.x, b.x), right = Math.max(a.x, b.x), top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
					points = [
						{
							x: left,
							y: top
						},
						{
							x: right,
							y: top
						},
						{
							x: right,
							y: bottom
						},
						{
							x: left,
							y: bottom
						}
					];
					segments = points.map((p, i) => [p, points[(i + 1) % 4]]);
					fillOverlap = command.show_fill !== false && right >= 0 && left <= width && bottom >= 0 && top <= height;
				} else if (kind === "channel" || kind === "fibonacci_retracement") {
					for (let i = 0; i + 1 < points.length; i += 2) segments.push([points[i], points[i + 1]]);
					if (kind === "channel" && command.show_midline !== false && points.length === 4) segments.push([{
						x: (points[0].x + points[2].x) / 2,
						y: (points[0].y + points[2].y) / 2
					}, {
						x: (points[1].x + points[3].x) / 2,
						y: (points[1].y + points[3].y) / 2
					}]);
				} else segments = points.slice(1).map((p, i) => [points[i], p]);
				if (points.every((p) => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height)) return "inside_plot";
				return fillOverlap || segments.some(([a, b]) => segmentInPlot(a, b, width, height)) ? "partially_clipped" : "outside_plot";
			} catch {
				return "unknown";
			}
		}
		function sanitizeDrawingFeedback(raw, allowed) {
			if (raw == null) return empty("not_reported");
			if (["not_reported", "invalid"].includes(raw.report_status)) return empty(raw.report_status);
			try {
				if (raw.schema_version !== 1 || !PHASES.includes(raw.phase) || !Array.isArray(raw.items) || raw.items.length > 360) throw Error("invalid_report");
				const objects = new Map(allowed.map((d) => [d.id, d.kind])), seen = /* @__PURE__ */ new Set();
				const items = raw.items.map((item) => {
					if (typeof item.id !== "string" || !item.id || item.id.length > 256 || objects.get(item.id) !== item.kind || seen.has(item.id) || !FEEDBACK_KINDS.includes(item.kind) || !FEEDBACK_STATUSES.includes(item.status) || !FEEDBACK_REASONS.includes(item.reason) || !STATUS_REASONS[item.status].includes(item.reason) || ![
						"unknown",
						"outside_time_viewport",
						"not_applicable"
					].includes(item.visibility) || item.time_range_overlap != null && typeof item.time_range_overlap !== "boolean") throw Error("invalid_item");
					if (item.reason === "outside_time_viewport" !== (item.visibility === "outside_time_viewport")) throw Error("invalid_visibility");
					const canvas = item.canvas_visibility ?? "unknown";
					if (!CANVAS_VISIBILITIES.includes(canvas) || item.status !== "created" && [
						"inside_plot",
						"partially_clipped",
						"outside_plot"
					].includes(canvas)) throw Error("invalid_canvas_visibility");
					seen.add(item.id);
					return {
						canvas_visibility: canvas,
						id: item.id,
						kind: item.kind,
						status: item.status,
						reason: item.reason,
						visibility: item.visibility,
						outside_loaded_price_envelope: item.outside_loaded_price_envelope === true,
						time_range_overlap: typeof item.time_range_overlap === "boolean" ? item.time_range_overlap : null
					};
				});
				if (seen.size !== objects.size) throw Error("incomplete_report");
				const evidence_scope = [
					"chart_object_api",
					"indicator_registry",
					"mixed_chart_api_and_indicator_registry"
				].includes(raw.evidence_scope) ? raw.evidence_scope : "chart_object_api";
				return {
					...empty("reported"),
					phase: raw.phase,
					evidence_scope,
					items
				};
			} catch {
				return empty("invalid");
			}
		}
		function expectedOverlay(command, rows, interval, times) {
			const types = {
				DRAW_HORIZONTAL_LINE: ["ftvHorizontalLine", "agentHorizontalLines"],
				DRAW_AGENT_TREND_LINE: ["ftvTrendLine", "agentTrendLines"],
				DRAW_AGENT_CHANNEL: ["ftvAgentChannel", "agentChannels"],
				DRAW_AGENT_RECTANGLE: ["ftvAgentRectangle", "agentRectangles"],
				DRAW_AGENT_FIBONACCI: ["ftvAgentFibonacci", "agentFibonacci"],
				DRAW_AGENT_POLYLINE: ["ftvAgentPolyline", "agentPolylines"],
				DRAW_AGENT_ANNOTATION: ["ftvAgentAnnotation", "agentAnnotations"]
			};
			const point = (p) => ({
				timestamp: Number(p?.time) * 1e3,
				value: Number(p?.price)
			});
			const type = command.type;
			if ([
				"DRAW_AGENT_CHANNEL",
				"DRAW_AGENT_RECTANGLE",
				"DRAW_AGENT_FIBONACCI",
				"DRAW_AGENT_POLYLINE",
				"DRAW_AGENT_ANNOTATION"
			].includes(type) && command.interval !== interval) return { skip: "period_mismatch" };
			let points, sourceTimes = [];
			if (type === "DRAW_HORIZONTAL_LINE") points = [{
				timestamp: rows.at(-1)?.time * 1e3,
				value: Number(command.price)
			}];
			else if (type === "DRAW_AGENT_ANNOTATION") try {
				const clean = { ...command };
				points = [{
					timestamp: clean.time * 1e3,
					value: clean.price
				}];
				sourceTimes = [clean.time];
				chartAnnotationText(clean);
			} catch {
				return { failure: "invalid_geometry" };
			}
			else if (type === "DRAW_AGENT_POLYLINE") try {
				points = polylineOverlayPoints(command);
				sourceTimes = command.points.map((p) => p.time);
			} catch {
				return { failure: "invalid_geometry" };
			}
			else if (type === "DRAW_AGENT_FIBONACCI") {
				sourceTimes = [command.from?.time, command.to?.time];
				try {
					points = fibonacciOverlayPoints(command);
				} catch {
					return { failure: "invalid_geometry" };
				}
			} else if (type === "DRAW_AGENT_RECTANGLE") {
				sourceTimes = [command.start_time, command.end_time];
				points = [{
					timestamp: command.start_time * 1e3,
					value: command.upper_price
				}, {
					timestamp: command.end_time * 1e3,
					value: command.lower_price
				}];
				if (!(command.start_time < command.end_time && command.lower_price > 0 && command.lower_price < command.upper_price)) return { failure: "invalid_geometry" };
			} else {
				sourceTimes = [
					command.from?.time,
					command.to?.time,
					...type === "DRAW_AGENT_CHANNEL" ? [command.parallel?.time] : []
				];
				if (!(command.from?.time < command.to?.time)) return { failure: "invalid_geometry" };
				points = type === "DRAW_AGENT_CHANNEL" ? [
					command.upper?.from,
					command.upper?.to,
					command.lower?.from,
					command.lower?.to
				].map(point) : [command.from, command.to].map(point);
				if (type === "DRAW_AGENT_CHANNEL" && (command.geometry_basis !== "candle_index_linear_price" || !command.parallel || command.parallel.time < command.from.time || command.parallel.time > command.to.time)) return { failure: "invalid_geometry" };
			}
			if (points.some((p) => !Number.isFinite(p.timestamp) || !Number.isFinite(p.value) || p.value <= 0)) return { failure: "invalid_geometry" };
			if (sourceTimes.some((time) => !times.has(time))) return { skip: "anchors_not_loaded" };
			return {
				name: types[type][0],
				group: types[type][1],
				points
			};
		}
		function collectDrawingFeedback(payload, context, chart, previous = [], phase = "current") {
			const commands = payload?.chartCommands ?? [], inventory = drawingInventory(payload ?? {});
			const after = new Set(inventory.map((d) => d.id));
			const deleted = drawingInventory({
				chartCommands: previous,
				interval: payload?.interval
			}).filter((d) => !after.has(d.id)), rows = context?.candles ?? [];
			const times = new Set(rows.map((r) => r.time));
			const ready = context?.state === "ready" && rows.length > 0;
			let canRead = false;
			try {
				canRead = typeof chart?.getOverlayById === "function";
			} catch {}
			const lookup = (id) => {
				try {
					return { value: chart.getOverlayById(id) };
				} catch {
					return { error: true };
				}
			};
			const viewport = context?.visible_range;
			const first = viewport?.available && rows[viewport.index_from]?.time;
			const last = viewport?.available && viewport.index_to_exclusive > viewport.index_from && rows[viewport.index_to_exclusive - 1]?.time;
			const low = rows.length ? Math.min(...rows.map((r) => r.low)) : NaN, high = rows.length ? Math.max(...rows.map((r) => r.high)) : NaN;
			const items = inventory.map((drawing) => {
				const cmd = commands.find((c) => c.id === drawing.id), item = {
					id: drawing.id,
					kind: drawing.kind,
					status: "unknown",
					reason: "context_not_ready",
					visibility: "unknown",
					outside_loaded_price_envelope: false,
					time_range_overlap: null
				};
				if (!ready) return item;
				if (phase === "rolled_back" || phase === "rollback_unknown") {
					item.reason = phase === "rolled_back" ? "application_rolled_back" : "rollback_unknown";
					return item;
				}
				if (["price_pattern", "nine_count"].includes(drawing.kind)) {
					if (cmd.interval !== (context.ui_interval || context.interval)) {
						item.status = "hidden";
						item.reason = "period_mismatch";
						item.visibility = "not_applicable";
						return item;
					}
					if (!(drawing.kind === "nine_count" ? (cmd.marks ?? []).every((m) => times.has(m.time)) : (cmd.pattern?.anchors ?? []).every((a) => times.has(a.time)) && (cmd.pattern?.type !== "platform" || times.has(cmd.pattern?.box?.start_time) && times.has(cmd.pattern?.box?.end_time)))) {
						item.status = "hidden";
						item.reason = "snapshot_outside_loaded_history";
						item.visibility = "not_applicable";
						return item;
					}
					const registry = chart?.__dshPatternGroupRegistry;
					if (!(registry instanceof Map)) {
						item.reason = "overlay_api_unavailable";
						return item;
					}
					item.status = registry.get(drawing.id) === cmd.geometry_hash ? "created" : "failed";
					item.reason = item.status === "created" ? "overlay_registered" : "overlay_missing";
					return item;
				}
				if ([
					"series_line",
					"price_band",
					"price_sticks"
				].includes(drawing.kind)) {
					if (cmd.interval !== (context.ui_interval || context.interval)) {
						item.status = "hidden";
						item.reason = "period_mismatch";
						item.visibility = "not_applicable";
						return item;
					}
					const registry = drawing.kind === "series_line" ? chart?.__dshSeriesLineRegistry : drawing.kind === "price_band" ? chart?.__dshPriceBandRegistry : chart?.__dshPriceSticksRegistry;
					if (!(registry instanceof Map)) {
						item.reason = "indicator_api_unavailable";
						return item;
					}
					item.status = registry.get(drawing.id) === (drawing.kind === "series_line" ? cmd.series_hash : drawing.kind === "price_band" ? cmd.band_hash : cmd.sticks_hash) ? "created" : "failed";
					item.reason = item.status === "created" ? "indicator_registered" : "indicator_missing";
					return item;
				}
				const expected = expectedOverlay(cmd, rows, context.ui_interval || context.interval, times);
				item.outside_loaded_price_envelope = (expected.points?.map((p) => p.value) ?? []).some((p) => p < low || p > high);
				if (!canRead) {
					item.reason = "overlay_api_unavailable";
					return item;
				}
				const observed = lookup(drawing.id);
				if (observed.error) {
					item.reason = "overlay_lookup_failed";
					return item;
				}
				if (expected.skip) {
					item.status = observed.value ? "unknown" : "hidden";
					item.reason = observed.value ? "overlay_mismatch" : expected.skip;
					item.visibility = "not_applicable";
					return item;
				}
				if (expected.failure) {
					item.status = "failed";
					item.reason = expected.failure;
					return item;
				}
				item.time_range_overlap = drawing.kind === "horizontal_line" ? first && last ? true : null : timeRangeOverlap(expected.points, first, last);
				if (!observed.value) {
					item.status = "failed";
					item.reason = "overlay_missing";
					return item;
				}
				const overlay = observed.value;
				let same = false;
				try {
					const actual = overlay.points;
					same = overlay.id === drawing.id && overlay.name === expected.name && overlay.groupId === expected.group && Array.isArray(actual) && actual.length === expected.points.length && actual.every((p, i) => p.timestamp === expected.points[i].timestamp && Number.isFinite(p.value) && Math.abs(p.value - expected.points[i].value) <= Math.max(1, Math.abs(p.value)) * 1e-10) && overlay.extendData?.label === (cmd.label || "") && overlay.extendData?.colorName === (cmd.color || "info") && (drawing.kind !== "channel" || overlay.extendData?.showMidline === (cmd.show_midline !== false)) && (drawing.kind !== "rectangle" || overlay.extendData?.showFill === (cmd.show_fill !== false)) && (drawing.kind !== "fibonacci_retracement" || JSON.stringify(overlay.extendData?.levels) === JSON.stringify(cmd.levels)) && (drawing.kind !== "labeled_polyline" || JSON.stringify(overlay.extendData?.pointLabels) === JSON.stringify(cmd.points.map((p) => p.label))) && (![
						"text_annotation",
						"number_annotation",
						"icon_annotation"
					].includes(drawing.kind) || overlay.extendData?.annotationKind === cmd.kind && (cmd.kind === "icon_annotation" ? overlay.extendData?.annotationIcon === cmd.icon : overlay.extendData?.text === chartAnnotationText(cmd)));
				} catch {
					item.reason = "overlay_lookup_failed";
					return item;
				}
				item.status = same ? "created" : "failed";
				item.reason = same ? "overlay_registered" : "overlay_mismatch";
				if (same) item.canvas_visibility = projectedCanvasVisibility(drawing.kind, cmd, expected, chart);
				if (same && item.time_range_overlap === false) {
					item.visibility = "outside_time_viewport";
					item.reason = "outside_time_viewport";
				}
				return item;
			});
			for (const drawing of deleted) {
				if (phase === "rolled_back" || phase === "rollback_unknown") {
					items.push({
						id: drawing.id,
						kind: drawing.kind,
						status: "unknown",
						reason: phase === "rolled_back" ? "application_rolled_back" : "rollback_unknown",
						visibility: "not_applicable",
						outside_loaded_price_envelope: false
					});
					continue;
				}
				if (!ready) {
					items.push({
						id: drawing.id,
						kind: drawing.kind,
						status: "unknown",
						reason: "context_not_ready",
						visibility: "not_applicable",
						outside_loaded_price_envelope: false
					});
					continue;
				}
				if (["price_pattern", "nine_count"].includes(drawing.kind)) {
					const registry = chart?.__dshPatternGroupRegistry;
					items.push({
						id: drawing.id,
						kind: drawing.kind,
						status: !(registry instanceof Map) ? "unknown" : registry.has(drawing.id) ? "failed" : "removed",
						reason: !(registry instanceof Map) ? "overlay_api_unavailable" : registry.has(drawing.id) ? "overlay_still_present" : "overlay_removed",
						visibility: "not_applicable",
						outside_loaded_price_envelope: false
					});
					continue;
				}
				if ([
					"series_line",
					"price_band",
					"price_sticks"
				].includes(drawing.kind)) {
					const registry = drawing.kind === "series_line" ? chart?.__dshSeriesLineRegistry : drawing.kind === "price_band" ? chart?.__dshPriceBandRegistry : chart?.__dshPriceSticksRegistry;
					items.push({
						id: drawing.id,
						kind: drawing.kind,
						status: !(registry instanceof Map) ? "unknown" : registry.has(drawing.id) ? "failed" : "removed",
						reason: !(registry instanceof Map) ? "indicator_api_unavailable" : registry.has(drawing.id) ? "indicator_still_present" : "indicator_removed",
						visibility: "not_applicable",
						outside_loaded_price_envelope: false
					});
					continue;
				}
				const observed = canRead ? lookup(drawing.id) : { error: true };
				items.push({
					id: drawing.id,
					kind: drawing.kind,
					status: observed.error ? "unknown" : observed.value ? "failed" : "removed",
					reason: observed.error ? canRead ? "overlay_lookup_failed" : "overlay_api_unavailable" : observed.value ? "overlay_still_present" : "overlay_removed",
					visibility: "not_applicable",
					outside_loaded_price_envelope: false
				});
			}
			const hasSeries = items.some((item) => [
				"series_line",
				"price_band",
				"price_sticks"
			].includes(item.kind)), hasOverlay = items.some((item) => ![
				"series_line",
				"price_band",
				"price_sticks"
			].includes(item.kind));
			return {
				schema_version: 1,
				phase,
				evidence_scope: hasSeries ? hasOverlay ? "mixed_chart_api_and_indicator_registry" : "indicator_registry" : "chart_object_api",
				geometry_visibility_basis: "browser_reported_plot_projection_excluding_labels",
				occlusion_verified: false,
				render_verified: false,
				pixel_verified: false,
				items
			};
		}
		//#endregion
		//#region src/client/chart-apply.ts
		/** Synchronous local-state guard; receipts are not proof of screen pixels. */
		const TOKEN = /^[A-Za-z0-9_-]{32}$/;
		function createChartApplyController(options) {
			const seen = /* @__PURE__ */ new Map();
			let applying = false;
			return {
				consume(command, publication) {
					const token = command?.candidate_chart_session, lease = command?.lease_id;
					if (typeof token !== "string" || !TOKEN.test(token) || typeof lease !== "string" || !TOKEN.test(lease)) return void 0;
					const previous = seen.get(token);
					if (previous) return previous.lease_id === lease ? previous : void 0;
					const receipt = {
						candidate_chart_session: token,
						lease_id: lease,
						status: "rejected",
						reason: "invalid_delivery"
					};
					seen.set(token, receipt);
					if (seen.size > 64 || applying || !options.conversationId || command.conversation_id !== options.conversationId || command.view_id !== options.viewId || command.context_ref !== publication.context_ref || command.expected_revision !== publication.revision || !Number.isSafeInteger(command.expires_at_ms) || command.expires_at_ms < Date.now()) return receipt;
					if (!options.isActive()) {
						receipt.reason = "inactive";
						return receipt;
					}
					try {
						if (observationKey(options.capture()) !== observationKey(command.base_state)) {
							receipt.reason = "local_state_changed";
							return receipt;
						}
						applying = true;
						const result = options.apply(command.payload, token);
						if (result?.then) throw Error("async_apply_not_supported");
						receipt.drawing_feedback = sanitizeDrawingFeedback(result, [...new Map([...command.base_state.drawings.filter((d) => d.origin === "ai"), ...drawingInventory(command.payload)].map((d) => [d.id, d])).values()]);
						const expected = {
							...command.base_state,
							source_chart_session: token,
							drawings: [...command.base_state.drawings.filter((d) => d.origin !== "ai"), ...drawingInventory(command.payload)]
						};
						if (observationKey(options.capture()) !== observationKey(expected)) {
							receipt.status = "outcome_unknown";
							receipt.reason = "apply_failed";
						} else {
							receipt.status = "applied";
							delete receipt.reason;
						}
					} catch (error) {
						receipt.status = error?.rolledBack === true ? "failed" : "outcome_unknown";
						receipt.reason = error?.rolledBack === true ? "apply_failed" : "rollback_failed";
						const allowed = [...new Map([...command.base_state.drawings.filter((d) => d.origin === "ai"), ...drawingInventory(command.payload)].map((d) => [d.id, d])).values()];
						receipt.drawing_feedback = sanitizeDrawingFeedback(error?.drawing_feedback, allowed);
					} finally {
						applying = false;
					}
					return receipt;
				},
				confirm(ack) {
					const local = seen.get(ack?.candidate_chart_session);
					if (!local || local.lease_id !== ack.lease_id || ack.apply_status !== "applied" || local.status !== "applied" || ack.confirmed_chart_session !== ack.candidate_chart_session) return;
					if (!local.confirmed) {
						options.confirm?.(ack.candidate_chart_session);
						local.confirmed = true;
					}
				}
			};
		}
		//#endregion
		//#region src/chart-source-status.ts
		/** Diagnostic only: never an edit capability, alignment bypass or rendering receipt. */
		const SOURCE_STATUS_REASONS = {
			not_checked: ["not_checked", "retry_observation"],
			chart_not_ready: ["not_checked", "wait_for_chart"],
			client_unsupported: ["blocked", "reload_client"],
			view_inactive: ["blocked", "activate_view"],
			ambiguous_views: ["blocked", "keep_one_active_view"],
			source_missing: ["blocked", "reopen_chart"],
			source_unavailable: ["blocked", "reopen_chart"],
			source_owner_mismatch: ["blocked", "reopen_chart"],
			source_unconfirmed: ["blocked", "check_drawing_status"],
			source_metadata_unknown: ["blocked", "check_chart_settings"],
			source_limit_exceeded: ["blocked", "reduce_range"],
			drawing_pending: ["checking", "check_drawing_status"],
			drawing_outcome_unknown: ["blocked", "check_drawing_status"],
			source_snapshot_mismatch: ["blocked", "retry_observation"],
			source_payload_invalid: ["blocked", "retry_observation"],
			source_handoff_pending: ["checking", "wait_for_report"],
			source_handoff_rejected: ["blocked", "retry_observation"],
			source_matches_view: ["aligned", "continue_guarded_workflow"],
			context_transport_unavailable: ["blocked", "retry_observation"],
			source_handoff_unavailable: ["blocked", "retry_observation"]
		};
		function sourceStatus(reason = "not_checked") {
			const [phase, next_action] = SOURCE_STATUS_REASONS[reason];
			return {
				schema_version: 1,
				scope: "source_handoff",
				phase,
				reason,
				next_action,
				edit_authorized: false
			};
		}
		function sanitizeSourceStatus(raw) {
			return sourceStatus(raw?.schema_version === 1 && typeof raw.reason === "string" && Object.hasOwn(SOURCE_STATUS_REASONS, raw.reason) ? raw.reason : "not_checked");
		}
		//#endregion
		//#region src/client/chart-context.ts
		/** One serial browser publisher per real view; no localStorage/history context fallback. */
		const CONTEXT_PUBLICATION_TIMEOUT_MS = 8e3;
		function createChartContextPublisher(options) {
			if (!options.conversationId) return {
				notify() {},
				retrySource() {},
				dispose() {}
			};
			const viewId = options.viewId ?? btoa(String.fromCharCode(...crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(24)))).replaceAll("+", "-").replaceAll("/", "_");
			const post = options.transport ?? (async (body, signal) => {
				const response = await (await fetch("/dsh-kline/context", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
					signal,
					keepalive: body.active === false && body.state === null && !body.receipt && !body.source_receipt
				})).json();
				if (!response.ok) {
					const failure = Error("context_publication_failed");
					if (response.error === "context_state_required") failure.code = "context_state_required";
					throw failure;
				}
				return response;
			});
			const requestedTimeout = options.publicationTimeoutMs;
			const timeout = typeof requestedTimeout === "number" && Number.isSafeInteger(requestedTimeout) && requestedTimeout > 0 && requestedTimeout <= 8e3 ? requestedTimeout : CONTEXT_PUBLICATION_TIMEOUT_MS;
			const inFlight = /* @__PURE__ */ new Set();
			function boundedPost(body) {
				return new Promise((resolve, reject) => {
					const controller = new AbortController();
					inFlight.add(controller);
					let settled = false;
					const finish = (done, value) => {
						if (settled) return;
						settled = true;
						clearTimeout(timer);
						inFlight.delete(controller);
						controller.signal.removeEventListener("abort", onAbort);
						done(value);
					};
					const onAbort = () => finish(reject, Error("context_publication_interrupted"));
					const timer = setTimeout(() => controller.abort(), timeout);
					controller.signal.addEventListener("abort", onAbort, { once: true });
					Promise.resolve().then(() => post(body, controller.signal)).then((value) => finish(resolve, value), (error) => finish(reject, error));
				});
			}
			let disposed = false, pageHidden = false, busy = false, pending = false, sequence = 0, lastState = "", lastActive;
			let scheduled = false, sourceRetryPending = false;
			let lastCaptured;
			let receipt;
			let sourceReceipt;
			let blockedSourceState = "", lastSourceStatus = "";
			function reportSourceStatus(value) {
				if (disposed) return;
				const cleaned = sanitizeSourceStatus(value), key = JSON.stringify(cleaned);
				if (key !== lastSourceStatus) {
					lastSourceStatus = key;
					try {
						options.onSourceStatus?.(cleaned);
					} catch {}
				}
			}
			const sourceCapable = Boolean(options.captureSource && options.bindSource && options.confirmSource);
			const applications = options.apply ? createChartApplyController({
				...options,
				viewId,
				apply: options.apply,
				isActive: () => !disposed && options.isActive(),
				confirm: (token) => {
					if (!disposed) options.confirm?.(token);
				}
			}) : void 0;
			async function flush() {
				if (busy) {
					pending = true;
					return;
				}
				busy = true;
				try {
					do {
						pending = false;
						if (sourceRetryPending) {
							sourceRetryPending = false;
							blockedSourceState = "";
							lastState = "";
						}
						const active = !disposed && !pageHidden && options.isActive();
						const state = disposed ? lastCaptured ?? {
							state: "empty",
							candles: [],
							drawings: []
						} : options.capture();
						lastCaptured = state;
						const serialized = JSON.stringify(state);
						const changed = serialized !== lastState;
						let feedback;
						if (!disposed && options.feedback) try {
							feedback = options.feedback();
						} catch {
							feedback = {
								report_status: "invalid",
								items: []
							};
						}
						const sourcePayload = !disposed && active && changed && sourceCapable && serialized !== blockedSourceState ? options.captureSource?.() : void 0;
						if (sourcePayload || sourceReceipt) reportSourceStatus(sourceStatus("source_handoff_pending"));
						const response = await boundedPost({
							conversation_id: options.conversationId,
							view_id: viewId,
							sequence: ++sequence,
							active,
							captured_at_ms: Date.now(),
							application_protocol: applications ? "guarded-view-v1" : void 0,
							state: changed || lastActive === void 0 || receipt || sourceReceipt ? state : null,
							...sourceCapable ? { source_protocol: "browser-source-v1" } : {},
							...sourcePayload ? { source_payload: sourcePayload } : {},
							...sourceReceipt ? { source_receipt: sourceReceipt } : {},
							...feedback ? { drawing_feedback: feedback } : {},
							...receipt ? { receipt } : {}
						});
						lastState = serialized;
						lastActive = active;
						if (!disposed) try {
							options.onPublished?.({
								...response,
								observed_source_key: drawingSourceKey(state)
							});
						} catch {}
						if (!disposed && options.onSourceStatus && JSON.stringify(options.capture()) !== serialized) {
							reportSourceStatus(sourceStatus("source_handoff_pending"));
							pending = true;
						} else reportSourceStatus(response.source_status);
						if (receipt && response.receipt?.candidate_chart_session === receipt.candidate_chart_session && response.receipt.lease_id === receipt.lease_id) {
							applications?.confirm(response.receipt);
							receipt = void 0;
							lastState = "";
						}
						if (response.application) {
							receipt = applications?.consume(response.application, response);
							if (receipt) pending = true;
						}
						if (sourceReceipt && response.source_receipt?.chart_session === sourceReceipt.chart_session && ["confirmed", "rejected"].includes(response.source_receipt.status)) {
							if (!disposed) options.confirmSource?.(sourceReceipt.chart_session, response.source_receipt.status === "confirmed");
							if (!disposed && response.source_receipt.status === "rejected") blockedSourceState = JSON.stringify(options.capture());
							sourceReceipt = void 0;
							lastState = "";
							pending = true;
						}
						const offer = response.source_handoff;
						if (offer && sourceCapable && !sourceReceipt && !receipt && !disposed && /^[A-Za-z0-9_-]{32}$/.test(offer.chart_session ?? "")) {
							sourceReceipt = {
								chart_session: offer.chart_session,
								status: "rejected"
							};
							if (options.isActive() && offer.context_ref === response.context_ref && offer.expected_revision === response.revision && offer.conversation_id === options.conversationId && offer.view_id === viewId && Number.isSafeInteger(offer.expires_at_ms) && offer.expires_at_ms >= Date.now() && observationKey(options.capture()) === observationKey(offer.base_state)) {
								options.bindSource?.(offer.chart_session, offer.base_state.source_chart_session);
								sourceReceipt.status = "bound";
							}
							pending = true;
						}
					} while (pending);
				} catch (error) {
					lastState = "";
					lastActive = void 0;
					reportSourceStatus(sourceStatus("context_transport_unavailable"));
					if (!disposed && !receipt && !sourceReceipt && error?.code === "context_state_required") pending = true;
				} finally {
					busy = false;
					if (pending) {
						pending = false;
						flush();
					}
				}
			}
			function notify() {
				if (disposed || scheduled) return;
				scheduled = true;
				queueMicrotask(() => {
					scheduled = false;
					if (!disposed) flush();
				});
			}
			const heartbeat = setInterval(notify, 2e3);
			const doc = typeof document === "undefined" ? void 0 : document;
			const win = typeof window === "undefined" ? void 0 : window;
			function pagehide() {
				if (disposed) return;
				pageHidden = true;
				let queued = false;
				try {
					const body = {
						conversation_id: options.conversationId,
						view_id: viewId,
						sequence: ++sequence,
						active: false,
						captured_at_ms: Date.now(),
						application_protocol: applications ? "guarded-view-v1" : void 0,
						state: {
							state: "empty",
							candles: [],
							drawings: []
						}
					};
					queued = win?.navigator?.sendBeacon?.("/dsh-kline/context", new Blob([JSON.stringify(body)], { type: "application/json" })) ?? false;
				} catch {}
				if (!queued) notify();
			}
			function pageshow() {
				pageHidden = false;
				lastState = "";
				lastActive = void 0;
				notify();
			}
			doc?.addEventListener("visibilitychange", notify);
			win?.addEventListener("focus", notify);
			win?.addEventListener("pagehide", pagehide);
			win?.addEventListener("pageshow", pageshow);
			notify();
			return {
				notify,
				async sync() {
					notify();
					const deadline = Date.now() + 5e3;
					while ((busy || scheduled || pending) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
					if (busy || scheduled || pending) throw Error("context_sync_pending");
				},
				retrySource() {
					if (disposed) return;
					sourceRetryPending = true;
					notify();
				},
				dispose() {
					if (disposed) return;
					disposed = true;
					clearInterval(heartbeat);
					doc?.removeEventListener("visibilitychange", notify);
					win?.removeEventListener("focus", notify);
					win?.removeEventListener("pagehide", pagehide);
					win?.removeEventListener("pageshow", pageshow);
					for (const controller of inFlight) controller.abort();
					flush();
				}
			};
		}
		//#endregion
		//#region src/client/generated-view.ts
		const PACKAGE_VERSION = "0.6.16";
		const VIEW_STYLE = "\n  :host {\n    --bg: #ffffff;\n    --bg-soft: #f7f9fb;\n    --border: #e7ebef;\n    --text: #20242b;\n    --text-soft: #7a828c;\n    --accent: #ff6b00;\n    /* A-share convention: red = up, green = down. Foreign symbols switch\n       these two variables through data-market=\"foreign\" below. */\n    --up: #f04462;\n    --down: #00b578;\n    --warn: #ff7a00;\n    --info: #00a5ef;\n    --danger: #f04462;\n    --success: #00b578;\n    --shadow: 0 2px 10px rgba(24, 32, 45, 0.08);\n  }\n  :host([data-theme=\"dark\"]) {\n    --bg: #15191f;\n    --bg-soft: #20262e;\n    --border: #303842;\n    --text: #f5f7fa;\n    --text-soft: #aeb7c2;\n    --up: #ff6179;\n    --down: #20c997;\n    --warn: #fbbf24;\n    --info: #60a5fa;\n    --danger: #ff6670;\n    --success: #20c997;\n    --shadow: 0 1px 2px rgba(0,0,0,0.2);\n  }\n  :host([data-market=\"foreign\"]) {\n    --up: #00b578;\n    --down: #f04462;\n  }\n  :host([data-theme=\"dark\"][data-market=\"foreign\"]) {\n    --up: #20c997;\n    --down: #ff6179;\n  }\n  :host[data-color-mode=\"international\"] { --up: #00b578; --down: #f04462; }\n  :host([data-theme=\"dark\"])[data-color-mode=\"international\"] { --up: #20c997; --down: #ff6179; }\n  :host, .dsh-kline-view-body {\n    margin: 0; padding: 0; overflow: hidden;\n    background: var(--bg); color: var(--text);\n    font-family: -apple-system, \"Segoe UI\", system-ui, \"PingFang SC\", \"Microsoft YaHei\", sans-serif;\n    font-size: 13px; line-height: 1.5;\n    -webkit-font-smoothing: antialiased;\n  }\n  .dsh-kline-view-body { display: flex; flex-direction: column; min-height: auto; }\n  #viewShell {\n    position: relative; display: flex; flex-direction: column;\n    isolation: isolate;\n    width: 100%; height: 100dvh; min-height: 0;\n    overflow: hidden; background: var(--bg);\n  }\n  #viewScroll {\n    flex: 1 1 auto; min-height: 0; width: 100%; padding-right: 16px;\n    overflow-x: auto; overflow-y: auto; scrollbar-width: none;\n  }\n  #viewShell.watchlist-rail-open #viewScroll {\n    width: calc(100% - 236px); margin-left: 236px;\n  }\n  /* KLineChart must never be resized below its usable drawing width. */\n  #viewContent { min-width: 340px; min-height: 100%; container-type: inline-size; }\n  #viewScroll::-webkit-scrollbar { display: none; width: 0; height: 0; }\n  #viewScrollbar {\n    position: absolute; z-index: 20; top: 0; right: 0; bottom: 0; width: 16px;\n    background: var(--bg-soft); border-left: 1px solid var(--border);\n    cursor: pointer; touch-action: none; user-select: none;\n  }\n  #viewScrollbar:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }\n  #viewScrollbarThumb {\n    position: absolute; top: 0; left: 3px; right: 3px; height: 40px;\n    border-radius: 999px; background: var(--text-soft); cursor: grab;\n    will-change: transform;\n  }\n  #viewScrollbarThumb:hover { background: var(--text); }\n  #viewScrollbarThumb.dragging { background: var(--accent); cursor: grabbing; }\n  * { box-sizing: border-box; }\n  .row { display: flex; align-items: center; gap: 8px; }\n  .muted { color: var(--text-soft); }\n  .chip {\n    display: inline-block; padding: 2px 7px; border-radius: 4px;\n    background: var(--bg-soft); border: 1px solid var(--border);\n    color: var(--text-soft); font-size: 11px;\n  }\n  header.bar, .bar {\n    display: flex; align-items: center; justify-content: space-between; gap: 8px;\n    padding: 9px 12px; border-bottom: 1px solid var(--border);\n  }\n  .title { font-weight: 700; font-size: 15px; }\n  .quote { display: flex; align-items: baseline; justify-content: flex-end; gap: 7px; min-width: 0; }\n  .close { font-size: 19px; font-weight: 700; font-variant-numeric: tabular-nums; }\n  .close.up { color: var(--up); }\n  .close.down { color: var(--down); }\n  .change { font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; }\n  .change.up { color: var(--up); }\n  .change.down { color: var(--down); }\n  .quote-meta { color: var(--text-soft); font-size: 11px; font-variant-numeric: tabular-nums; }\n  .btn {\n    min-height: 28px; padding: 4px 9px; border-radius: 4px; border: 1px solid var(--border);\n    background: var(--bg-soft); color: var(--text); cursor: pointer; font-size: 12px; white-space: nowrap;\n  }\n  .btn:hover { border-color: #cfd6de; background: #eef2f6; }\n  :host([data-theme=\"dark\"]) .btn:hover { background: #2a323c; border-color: #465260; }\n  .btn.primary { background: var(--accent); color: #fff; border-color: var(--accent); }\n  .btn.active { background: var(--accent); color: #fff; border-color: var(--accent); }\n  .btn.data-unavailable:not(.active) { opacity: .58; border-style: dashed; }\n  .icon-btn { width: 28px; min-width: 28px; padding: 0; display: inline-grid; place-items: center; font-size: 16px; line-height: 1; }\n  .settings-toggle { width: 30px; min-width: 30px; height: 30px; padding: 0; display: inline-grid; place-items: center; font-family: \"Segoe UI Symbol\", \"Noto Sans Symbols 2\", sans-serif; font-size: 26px; line-height: 1; }\n  .workspace-bar {\n    display: flex; align-items: center; gap: 7px; min-height: 42px; padding: 6px 12px;\n    border-bottom: 1px solid var(--border); background: var(--bg-soft);\n  }\n  .brand { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; min-width: 132px; color: var(--text); }\n  .brand-logo { width: 25px; height: 25px; object-fit: contain; border-radius: 3px; }\n  .brand-product { font-size: 13px; font-weight: 750; }\n  .workspace-tabbar { display: flex; min-width: 0; padding: 5px 12px; border-bottom: 1px solid var(--border); background: var(--bg-soft); }\n  .workspace-tabbar[hidden] { display: none; }\n  /* Tabs describe the open workspaces and stay out of the search/action row. */\n  .workspace-tabs { display: flex; flex: 1 1 auto; align-items: center; gap: 4px; min-width: 0; overflow-x: auto; scrollbar-width: none; }\n  .workspace-tabs:empty { display: none; }\n  .workspace-tabs::-webkit-scrollbar { display: none; }\n  .workspace-tab { display: flex; flex: 0 0 auto; align-items: center; min-width: 0; max-width: 166px; height: 28px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); }\n  .workspace-tab.active { border-color: var(--accent); box-shadow: inset 0 -2px 0 var(--accent); }\n  .workspace-tab-select, .workspace-tab-close { border: 0; background: transparent; color: var(--text); cursor: pointer; height: 100%; }\n  .workspace-tab-select { flex: 0 1 142px; width: 142px; min-width: 0; max-width: 142px; padding: 0 6px 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }\n  .workspace-tab-close { width: 22px; padding: 0; color: var(--text-soft); font-size: 16px; line-height: 1; }\n  .workspace-tab-close:hover { color: var(--down); }\n  /* transform creates a stacking context: keep the whole search control above\n     later quote/navigation rows, not just its nested results list. */\n  .symbol-search { position: absolute; z-index: 60; top: 6px; left: 50%; flex: 0 0 195px; width: min(195px, calc(100% - 360px)); min-width: 160px; max-width: 195px; margin: 0; transform: translateX(-50%); }\n  .symbol-search-form { position: relative; display: block; }\n  .symbol-search input { width: 100%; min-width: 0; height: 28px; padding: 4px 50px 4px 7px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--text); font: inherit; }\n  .symbol-search input:focus { outline: 2px solid color-mix(in srgb, var(--accent) 42%, transparent); outline-offset: 0; border-color: var(--accent); }\n  .search-clear { position: absolute; top: 50%; right: 29px; transform: translateY(-50%); width: 20px; height: 20px; padding: 0; border: 0; background: transparent; color: var(--text-soft); cursor: pointer; font: inherit; }\n  .symbol-search input:placeholder-shown + .search-clear { display: none; }\n  .search-enter-hint { position: absolute; top: 50%; right: 8px; transform: translateY(-50%); color: var(--text-soft); font-size: 16px; line-height: 1; pointer-events: none; user-select: none; }\n  .search-results { position: absolute; z-index: 40; top: calc(100% + 5px); left: 0; right: 0; display: none; max-height: 252px; overflow: auto; border: 1px solid var(--border); border-radius: 5px; background: var(--bg); box-shadow: var(--shadow); }\n  .search-results.open { display: block; }\n  .search-result { width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 8px; padding: 7px 8px; border: 0; border-bottom: 1px solid var(--border); background: transparent; color: var(--text); text-align: left; cursor: pointer; font: inherit; }\n  .search-result:last-child { border-bottom: 0; }\n  .search-result:hover, .search-result:focus { background: var(--bg-soft); outline: none; }\n  .search-result[aria-selected=\"true\"] { background: color-mix(in srgb, var(--accent) 10%, var(--bg)); box-shadow: inset 2px 0 0 var(--accent); }\n  .search-result-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; }\n  .search-result-symbol, .search-result-quote { color: var(--text-soft); font-size: 10px; font-variant-numeric: tabular-nums; }\n  .search-result-quote.up { color: var(--up); }\n  .search-result-quote.down { color: var(--down); }\n  .search-empty { padding: 8px; color: var(--text-soft); font-size: 11px; }\n  .search-failure { display: flex; align-items: center; justify-content: space-between; gap: 6px; }\n  .search-failure .btn { flex: 0 0 auto; font-size: 11px; }\n  .ftshare-website { display: inline-flex; align-items: center; height: 30px; padding-inline: 8px; color: var(--accent); font-weight: 600; text-decoration: none; }\n  .ftshare-website:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }\n  .ftshare-onboarding-links { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 7px; }\n  .ftshare-onboarding-links .btn { display: inline-flex; align-items: center; text-decoration: none; }\n  .header-controls { position: absolute; top: 6px; right: 12px; display: flex; align-items: center; gap: 4px; }\n  /* Column count must track the number of action buttons actually rendered.\n     The bar previously declared 3 tracks for (select + add + delete); adding\n     the rename button made it 4 children, so the last one wrapped to a second\n     row and the label overflowed the rail header.  Using an explicit button\n     container keeps the tracks correct however many actions exist. */\n  .watchlist-groupbar { display: flex; align-items: center; gap: 6px; padding: 8px; border-bottom: 1px solid var(--border); background: var(--bg); }\n  .watchlist-group-select { flex: 1 1 auto; min-width: 0; }\n  .watchlist-group-actions { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }\n  .watchlist-group-select { min-width: 0; height: 28px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; font-size: 11px; }\n  .watchlist-group-action { display: inline-grid; place-items: center; width: 28px; min-width: 28px; min-height: 28px; height: 28px; padding: 0; color: var(--text-soft); font-size: 16px; line-height: 1; }\n  .watchlist-group-action:hover:not(:disabled) { color: var(--text); border-color: color-mix(in srgb, var(--accent) 38%, var(--border)); background: var(--bg-soft); }\n  #watchlistRailGroupDeleteBtn:hover:not(:disabled) { color: var(--down); border-color: color-mix(in srgb, var(--down) 42%, var(--border)); }\n  .watchlist-items { max-height: 252px; overflow-y: auto; }\n  .watchlist-empty { padding: 12px 9px; color: var(--text-soft); font-size: 11px; }\n  .watchlist-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; width: 100%; padding: 7px 7px 7px 9px; border: 0; border-bottom: 1px solid var(--border); background: transparent; color: var(--text); text-align: left; cursor: pointer; font: inherit; }\n  .watchlist-item:hover { background: var(--bg-soft); }\n  .watchlist-item-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; }\n  .watchlist-item-symbol { color: var(--text-soft); font-size: 10px; }\n  .watchlist-remove { align-self: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--text-soft); cursor: pointer; font-size: 17px; line-height: 1; }\n  .watchlist-remove:hover { color: var(--down); background: var(--bg-soft); }\n  .watchlist-toggle.watched { color: var(--accent); border-color: var(--accent); }\n  .watch-current-star { width: 24px; min-width: 24px; height: 24px; padding: 0; display: inline-grid; place-items: center; border: 0; background: transparent; color: var(--text-soft); cursor: pointer; }\n  .watch-current-star .icon-glyph { width: 17px; height: 17px; flex: 0 0 17px; }\n  .watch-current-star:hover { color: var(--accent); }\n  .watch-current-star.watched { color: var(--accent); }\n  .watch-current-star.watched svg path { fill: currentColor; }\n  .watch-current-star:disabled { opacity: .5; cursor: default; }\n  .watch-current-star:disabled:hover { color: var(--text-soft); }\n  .watch-current-star:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; border-radius: 3px; }\n  .watchlist-rail-toggle {\n    position: static; z-index: 26; width: 30px; min-width: 30px; height: 30px;\n    display: inline-grid; place-items: center; padding: 0; border-radius: 4px;\n    box-shadow: none; font-family: \"Segoe UI Symbol\", \"Noto Sans Symbols 2\", sans-serif; font-size: 18px; line-height: 1;\n  }\n  .watchlist-rail {\n    position: absolute; z-index: 24; top: 0; bottom: 31px; left: 0; width: 236px;\n    display: flex; flex-direction: column; border-right: 1px solid var(--border); background: var(--bg);\n    box-shadow: var(--shadow); transform: translateX(-100%); transition: transform 160ms ease;\n    /* A translated off-canvas rail can still paint overflowing descendants at\n       the edge of the panel.  Keep it genuinely hidden until it is opened so\n       controls from the group bar can never overlap the quote header. */\n    visibility: hidden; pointer-events: none;\n  }\n  #viewShell.watchlist-rail-open .watchlist-rail { transform: translateX(0); visibility: visible; pointer-events: auto; box-shadow: none; }\n  .watchlist-rail-header { display: flex; align-items: center; justify-content: space-between; min-height: 42px; padding: 6px 8px 6px 10px; border-bottom: 1px solid var(--border); font-size: 12px; font-weight: 750; }\n  .watchlist-rail-items { flex: 1 1 auto; max-height: none; overflow-y: auto; }\n  .watchlist-rail .watchlist-item { min-height: 52px; }\n  .watchlist-rail .watchlist-item.current { background: color-mix(in srgb, var(--accent) 9%, var(--bg)); box-shadow: inset 2px 0 0 var(--accent); }\n  .watchlist-overview { display: grid; gap: 7px; padding: 8px; border-bottom: 1px solid var(--border); }\n  .watchlist-summary { display: flex; justify-content: space-between; gap: 6px; color: var(--text-soft); font-size: 10px; font-variant-numeric: tabular-nums; }\n  .watchlist-summary .up { color: var(--up); } .watchlist-summary .down { color: var(--down); }\n  .watchlist-batchbar { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 5px; }\n  .watchlist-sort { min-width: 0; height: 27px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; font-size: 11px; }\n  .watchlist-batch-open, .watchlist-import { min-height: 27px; padding-inline: 7px; font-size: 11px; white-space: nowrap; }\n  .watchlist-item { grid-template-columns: minmax(0, 1fr) auto; }\n  .watchlist-item-main { min-width: 0; }\n  .watchlist-quote { align-self: center; text-align: right; font-size: 11px; font-variant-numeric: tabular-nums; }\n  .watchlist-quote .up { color: var(--up); } .watchlist-quote .down { color: var(--down); }\n  .watchlist-quote .muted { font-size: 10px; }\n  .watchlist-select { width: 14px; height: 14px; margin: 0 5px 0 0; vertical-align: -2px; accent-color: var(--accent); }\n  .market-ticker { position: relative; z-index: 18; flex: 0 0 31px; width: calc(100% - 16px); margin-right: 16px; display: none; height: 31px; overflow: hidden; align-items: center; border-top: 1px solid var(--border); background: color-mix(in srgb, var(--bg) 94%, transparent); backdrop-filter: blur(7px); font-size: 11px; font-variant-numeric: tabular-nums; }\n  .market-ticker.visible { display: flex; }\n  .market-ticker.placeholder { color: var(--text-soft); }\n  #viewShell.ticker-visible #viewScrollbar { bottom: 31px; }\n  .market-ticker-flow { flex: 1 1 auto; min-width: 0; overflow: hidden; }\n  .market-ticker-track { display: flex; align-items: center; min-width: max-content; gap: 22px; padding: 0 13px; white-space: nowrap; }\n  .market-ticker-track.scrolling { animation: ticker-scroll 28s linear infinite; }\n  .market-ticker:hover .market-ticker-track { animation-play-state: paused; }\n  .ticker-item { display: inline-flex; align-items: baseline; gap: 5px; margin: 0; padding: 2px 6px; border: 0; border-radius: 4px; color: inherit; background: transparent; font: inherit; cursor: pointer; }\n  .ticker-item:hover { background: color-mix(in srgb, var(--bg-soft) 80%, transparent); }\n  .ticker-item:focus-visible { outline: 2px solid var(--info); outline-offset: 0; }\n  .ticker-market { color: var(--text-soft); font-size: 9px; font-weight: 700; letter-spacing: .2px; }\n  .ticker-name { color: var(--text); font-weight: 650; }\n  .ticker-price { color: var(--text); }\n  .ticker-change.up { color: var(--up); }\n  .ticker-change.down { color: var(--down); }\n  .market-ticker-meta { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 5px; min-height: 22px; margin-right: 8px; padding-left: 7px; border-left: 1px solid var(--border); color: var(--text-soft); font-size: 10px; white-space: nowrap; }\n  .ticker-source-badge { padding: 1px 5px; border-radius: 3px; color: var(--info); background: color-mix(in srgb, var(--info) 12%, transparent); font-weight: 700; text-decoration: none; white-space: nowrap; }\n  .ticker-source-badge:hover { text-decoration: underline; }\n  .ticker-state { padding: 1px 4px; border-radius: 3px; background: var(--bg-soft); font-weight: 700; }\n  .ticker-state.delayed { color: var(--warn); }\n  .ticker-state.closed, .ticker-state.stale { color: var(--text-soft); }\n  .ticker-state.stale { color: var(--danger); }\n  .ticker-placeholder { padding: 0 13px; font-size: 10px; }\n  @keyframes ticker-scroll { from { transform: translateX(0); } to { transform: translateX(-30%); } }\n  .timebar { position: relative; display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 38px; padding: 5px 12px; border-bottom: 1px solid var(--border); white-space: nowrap; }\n  .timebar-group { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }\n  .drawing-multi-options { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; max-height: 88px; overflow: auto; padding: 6px 0; border-top: 1px solid var(--border); }\n  .drawing-multi-options[hidden] { display: none; }\n  .drawing-multi-options input { accent-color: var(--accent); }\n  .drawing-workbench.multi-mode .workbench-primary-row, .drawing-workbench.multi-mode #patternWorkbench { display: none; }\n  .drawing-multi-options label { display: inline-flex; align-items: center; gap: 4px; min-height: 28px; white-space: nowrap; font-size: 12px; }\n  .drawing-multi-options .btn { height: 28px; min-height: 28px; padding: 2px 8px; }\n  .drawing-history-actions { display: flex; gap: 2px; flex: 0 0 auto; }\n  .drawing-history-actions .btn { width: 28px; min-width: 28px; height: 28px; padding: 4px; }\n  .drawing-history-actions svg { width: 16px; height: 16px; }\n  .drawing-selection-actions { display: flex; gap: 8px; align-items: center; padding: 4px 12px; border-bottom: 1px solid var(--border); min-width: 0; }\n  .drawing-selection-actions[hidden], .drawing-anchor-editor[hidden], .drawing-action-status[hidden] { display: none; }\n  .drawing-selection-actions .muted { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }\n  .drawing-selection-actions .btn { flex: 0 0 auto; height: 28px; min-height: 28px; padding: 2px 8px; }\n  #drawingSelectedName { font-weight: 600; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n  .drawing-action-status { padding: 3px 12px; font-size: 12px; }\n  .drawing-anchor-editor { display: flex; gap: 10px; align-items: center; overflow-x: auto; padding: 4px 12px; border-bottom: 1px solid var(--border); }\n  .drawing-anchor-editor label { display: flex; align-items: center; gap: 6px; white-space: nowrap; font-size: 12px; }\n  .drawing-anchor-editor input { width: 104px; height: 28px; min-height: 28px; padding: 2px 6px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; }\n  .drawing-anchor-editor input:focus { outline: 2px solid color-mix(in srgb, var(--accent) 42%, transparent); border-color: var(--accent); }\n  .drawing-selection-layer { position: absolute; inset: 0; z-index: 9; pointer-events: none; overflow: hidden; }\n  .drawing-anchor-handle { position: absolute; width: 13px; height: 13px; padding: 0; border: 2px solid #ff6b00; border-radius: 50%; background: var(--bg); transform: translate(-50%, -50%); pointer-events: auto; touch-action: none; cursor: grab; }\n  .drawing-anchor-handle:active { cursor: grabbing; }\n  .drawing-anchor-handle:focus-visible { outline: 2px solid #ff6b00; outline-offset: 3px; }\n  .toolbar-zoom { display: flex; gap: 2px; margin-left: auto; }\n  .toolbar-zoom .btn { width: 28px; min-width: 28px; min-height: 28px; padding: 2px; }\n  .timebar-divider { width: 1px; align-self: stretch; background: var(--border); flex: 0 0 1px; }\n  .timebar .btn { min-width: 36px; }\n  .timebar .btn.active { box-shadow: inset 0 -2px 0 rgba(255,255,255,.5); }\n  .range-custom-popover {\n    position: absolute; z-index: 42; top: calc(100% + 5px); left: 12px; display: none; width: min(330px, calc(100vw - 28px));\n    padding: 9px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); box-shadow: var(--shadow);\n  }\n  .range-custom-popover.open { display: grid; grid-template-columns: 1fr 1fr auto; gap: 6px; }\n  .range-custom-popover input { min-width: 0; height: 28px; padding: 4px 6px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; }\n  .toolbar { position: relative; z-index: 35; padding: 7px 12px; border-bottom: 1px solid var(--border); background: var(--bg); }\n  .market-data-status { display: flex; align-items: center; gap: 7px; min-height: 27px; padding: 4px 12px; border-bottom: 1px solid var(--border); color: var(--text-soft); font-size: 10px; font-variant-numeric: tabular-nums; }\n  .market-data-status[hidden] { display: none; }\n  .market-data-status strong { color: var(--text); font-weight: 600; }\n  .market-data-status .data-status { padding: 1px 4px; border-radius: 3px; background: var(--bg-soft); }\n  .market-data-status .data-status.live { color: var(--up); }\n  .market-data-status .data-status.delayed { color: var(--warn); }\n  .market-data-status .data-status.closed { color: var(--text-soft); }\n  .market-data-status .data-status.stale { color: var(--danger); }\n  .data-source-link { color: var(--text); font-weight: 600; text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 45%, transparent); text-underline-offset: 2px; }\n  .data-source-link:hover { color: var(--accent); }\n  .data-source-hint { color: var(--text-soft); }\n  .market-data-refresh { width: 24px; min-width: 24px; margin-left: auto; padding: 0; }\n  .market-data-refresh.loading { animation: ticker-spin .7s linear infinite; }\n  .toolbar-hint { display: none; }\n  .toolbar-actions { display: flex; align-items: center; flex-wrap: nowrap; gap: 5px; min-width: 0; width: 100%; }\n  .toolbar-indicators, .toolbar-primary, .toolbar-tools { display: contents; }\n  .toolbar-actions > .toolbar-zoom { flex: 0 0 auto; }\n  .overflow-menu { position: relative; flex: 0 0 auto; }\n  .overflow-menu[hidden] { display: none !important; }\n  .overflow-menu > .btn { display: grid; place-items: center; width: 28px; min-width: 28px; padding: 0; }\n  .overflow-menu > .btn svg { width: 14px; height: 14px; transition: transform 120ms ease; }\n  .overflow-menu.open > .btn svg { transform: rotate(180deg); }\n  .overflow-panel { position: absolute; z-index: 90; top: calc(100% + 5px); right: 0; display: none; min-width: 138px; max-width: min(240px, calc(100vw - 24px)); padding: 5px; border: 1px solid var(--border); border-radius: 5px; background: var(--bg); box-shadow: var(--shadow); }\n  .overflow-menu.open > .overflow-panel { display: grid; gap: 3px; }\n  .overflow-panel > .btn, .overflow-panel > div > .btn { width: 100%; min-height: 28px; text-align: left; }\n  .overflow-panel > div { width: 100%; }\n  .timebar .btn, .toolbar-actions .btn, .workbench-tool-row .btn, .overflow-panel .btn { height: 28px; min-height: 28px; padding-block: 2px; }\n  .inline-panel-collapse { position: sticky; bottom: -2px; z-index: 2; display: flex; align-items: center; justify-content: center; width: 100%; min-height: 22px; margin-top: 5px; border: 0; border-top: 1px solid var(--border); background: color-mix(in srgb, var(--accent) 7%, var(--bg)); color: var(--accent); font-size: 17px; font-weight: 700; line-height: 1; cursor: pointer; }\n  .inline-panel-collapse:hover, .inline-panel-collapse:focus-visible { background: color-mix(in srgb, var(--accent) 15%, var(--bg)); }\n  .inline-panel-collapse:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }\n  .drawing-workbench > .inline-panel-collapse { grid-column: 1 / -1; }\n  .toolbar-primary > .btn, .toolbar-indicators .indicator-menu-wrap > .btn, .toolbar-tools > div > .btn { min-height: 28px; padding-inline: 9px; }\n  #drawingWorkbenchToggle[aria-expanded=\"true\"] { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 700; }\n  #drawingWorkbenchToggle[aria-expanded=\"true\"]:hover { filter: brightness(.93); }\n  #drawingWorkbench.patterns-mode > :not(#workbenchToolRow):not(#patternWorkbench):not(#clearPopover):not(.inline-panel-collapse) { display: none !important; }\n  #patternWorkbench[hidden] { display: none !important; }\n  #patternManual[hidden] { display: none !important; }\n  .workbench-tool-row { grid-column: 1 / -1; display: flex; align-items: center; flex-wrap: nowrap; gap: 5px; min-width: 0; padding-bottom: 6px; border-bottom: 1px solid var(--border); }\n  .workbench-tool-row #workbenchTypeField { flex: 1 1 150px; min-width: 110px; max-width: 190px; width: auto; }\n  .workbench-tool-row #workbenchTypeField select { height: 28px; padding-block: 2px; }\n  .workbench-tool-row > .workbench-actions, .workbench-tool-row > .pattern-actions { flex: 0 0 auto; flex-wrap: nowrap; gap: 5px; }\n  .workbench-tool-row > .workbench-actions .btn, .workbench-tool-row > .pattern-actions .btn { height: 28px; min-height: 28px; padding: 2px 8px; }\n  #drawingWorkbench.patterns-mode .workbench-tool-row > .workbench-actions, #drawingWorkbench:not(.patterns-mode) .workbench-tool-row > .pattern-actions { display: none; }\n  .workbench-tool-row #workbenchTypeField > span, #workbenchPriceField > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }\n  .pattern-workbench { grid-column: 1 / -1; display: grid; gap: 6px; padding: 0; }\n  #patternModeTitle { display: none; }\n  #patternModeTitle strong { color: var(--text); font-size: 13px; }\n  #patternModeTitle .muted, #patternScope { font-size: 12px; line-height: 1.45; }\n  .pattern-tabs, .pattern-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }\n  .pattern-options { display: flex; gap: 8px; flex-wrap: wrap; align-items: end; }\n  .pattern-options label { display: grid; gap: 4px; min-width: 0; flex: 1 1 130px; color: var(--text-soft); font-size: 12px; }\n  .pattern-options input, .pattern-options select { width: 100%; min-width: 0; height: 28px; padding: 3px 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--text); font: inherit; font-size: 13px; }\n  .pattern-actions .btn { min-height: 28px; padding: 2px 8px; font-size: 12px; }\n  .pattern-actions .btn[aria-expanded=\"true\"], .workbench-actions .btn[aria-expanded=\"true\"] { box-shadow: inset 0 -2px 0 rgba(255,255,255,.65); }\n  .pattern-actions #patternScope { margin-left: auto; color: var(--text-soft); }\n  .pattern-options-panel { padding: 7px 0 2px; border-top: 1px solid var(--border); }\n  .pattern-options-panel[hidden], #workbenchAdvanced[hidden] { display: none; }\n  .pattern-options-panel .pattern-options label { flex: 0 1 160px; }\n  .pattern-result { display: flex; gap: 6px; max-width: 100%; overflow-x: auto; overflow-y: hidden; font-size: 12px; line-height: 1.35; scrollbar-width: thin; }\n  .pattern-result button { flex: 0 0 auto; min-height: 32px; display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; text-align: left; overflow: hidden; line-height: 1.25; font-size: 12px; border-radius: 5px; }\n  .pattern-result button.selected { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 7%, var(--bg)); }\n  .pattern-result button .candidate-title { color: var(--text); font-weight: 650; }\n  .pattern-result button .candidate-meta { color: var(--text-soft); font-size: 11px; }\n  .pattern-selection-detail { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 5px 7px; border-radius: 5px; background: var(--bg-soft); color: var(--text-soft); font-size: 11px; }\n  .pattern-selection-detail strong { color: var(--text); }\n  .pattern-selection-detail[hidden] { display: none; }\n  .pattern-result:empty { display: none; }\n  .pattern-quality-details { color: var(--text-soft); font-size: 12px; line-height: 1.45; }\n  .pattern-quality-details[hidden] { display: none; }\n  .pattern-quality-details summary { width: fit-content; cursor: pointer; }\n  .pattern-quality-details .pattern-result { margin-top: 6px; max-height: 90px; }\n  .pattern-style-details { color: var(--text-soft); font-size: 12px; }\n  .pattern-style-details summary { width: fit-content; cursor: pointer; }\n  .pattern-style-details .pattern-options { margin-top: 8px; }\n  .pattern-details-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; }\n  .pattern-details-row > details[open] { flex-basis: 100%; }\n  .pattern-settings-details { color: var(--text-soft); font-size: 12px; }\n  .pattern-settings-details summary { width: fit-content; cursor: pointer; }\n  .pattern-settings-details .pattern-options { margin-top: 6px; }\n  .toolbar-shortcuts { display: none; }\n  .toolbar .indicator-menu-wrap, .toolbar .alert-menu-wrap, .toolbar .compare-menu-wrap, .toolbar .drawing-menu-wrap, .toolbar .level-menu-wrap { position: static; }\n  .toolbar .indicator-popover, .toolbar .alert-popover, .toolbar .compare-popover, .toolbar .drawing-popover, .toolbar .level-popover {\n    top: calc(100% + 5px); left: 8px; right: auto; width: min(336px, calc(100% - 16px)); max-height: min(70vh, 500px); overflow-y: auto;\n  }\n  .indicator-saved-tools { margin-top: 7px; color: var(--text-soft); font-size: 11px; }\n  .indicator-saved-tools summary, .indicator-settings summary { width: fit-content; cursor: pointer; }\n  .indicator-settings { margin-top: 7px; color: var(--text-soft); font-size: 11px; }\n  .indicator-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 7px; }\n  .indicator-footer .indicator-unit, .indicator-footer .indicator-apply { margin: 0; padding: 0; border: 0; }\n  .indicator-saved-actions, .workbench-candidate-list { display: flex; flex-wrap: wrap; gap: 6px; }\n  .workbench-candidate-list[hidden], #workbenchIndicatorTitle[hidden] { display: none; }\n  .workbench-candidate-list { margin-top: 8px; }\n  #workbenchIndicatorTitle { font-weight: 700; align-self: center; }\n  .workbench-legacy { margin-top: 8px; color: var(--text-soft); font-size: 11px; }\n  .workbench-anchor-entry { display: flex; align-items: end; gap: 5px; min-width: 0; }\n  .workbench-anchor-entry .workbench-field { flex: 1; }\n  .workbench-anchor-entry .btn { min-height: 29px; }\n  .level-popover .key-level-plan { display: block; padding: 6px 0; border: 0; background: none; }\n  .level-popover .key-level-plan[hidden] { display: none; }\n  .indicator-unit { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 9px; padding-top: 9px; border-top: 1px solid var(--border); font-size: 11px; }\n  .indicator-menu-wrap { position: relative; }\n  .clear-menu-wrap { position: relative; }\n  .clear-popover { display: none; align-items: center; gap: 8px; padding: 8px 0 0; border-top: 1px solid var(--border); }\n  .clear-popover.open { display: flex; }\n  .clear-popover-actions { display: flex; justify-content: flex-end; gap: 6px; }\n  .clear-scope { flex: 1; color: var(--text-soft); font-size: 12px; margin: 0; line-height: 1.4; }\n  .indicator-popover {\n    position: absolute; z-index: 30; right: 0; top: calc(100% + 6px); width: min(336px, calc(100vw - 34px));\n    display: none; padding: 10px; border: 1px solid var(--border); border-radius: 6px;\n    background: var(--bg); box-shadow: var(--shadow);\n  }\n  .indicator-popover.open { display: block; }\n  .settings-menu-wrap { position: static; }\n  .settings-popover { position: absolute; z-index: 100; top: 0; right: 0; bottom: 31px; display: block; width: min(292px, 86vw); padding: 0 12px 12px; overflow-y: auto; border: 1px solid var(--border); border-right: 0; border-radius: 7px 0 0 7px; background: var(--bg); box-shadow: var(--shadow); color: var(--text-soft); font-size: 11px; line-height: 1.6; transform: translateX(100%); transition: transform 160ms ease; pointer-events: none; }\n  .settings-popover.open { transform: translateX(0); pointer-events: auto; }\n  .settings-heading { position: sticky; z-index: 1; top: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 48px; margin-bottom: 8px; border-bottom: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 13px; font-weight: 750; }\n  .settings-heading-title { display: flex; align-items: baseline; gap: 6px; min-width: 0; }\n  .settings-heading-en { color: var(--text-soft); font-size: 11px; font-weight: 600; }\n  .settings-close { width: 30px; min-width: 30px; height: 30px; padding: 0; display: inline-grid; place-items: center; font-size: 20px; line-height: 1; }\n  .settings-menu-list { display: grid; gap: 4px; }\n  .settings-menu-item { width: 100%; min-height: 32px; padding: 5px 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); text-align: left; cursor: pointer; font: inherit; font-size: 12px; }\n  .settings-menu-item:hover, .settings-menu-item:focus-visible { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 7%, var(--bg-soft)); outline: none; }\n  .settings-menu-item[aria-expanded=\"true\"] { border-color: var(--accent); border-radius: 4px 4px 0 0; background: color-mix(in srgb, var(--accent) 8%, var(--bg-soft)); }\n  .settings-section[hidden], .settings-menu-list[hidden] { display: none; }\n  .settings-menu-list > .settings-section { margin: -4px 0 4px; padding: 8px; border: 1px solid var(--accent); border-top: 0; border-radius: 0 0 4px 4px; background: var(--bg); }\n  .icon-glyph { display: block; width: 18px; height: 18px; flex: 0 0 18px; }\n  .icon-glyph svg { display: block; width: 100%; height: 100%; }\n  .settings-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 34px; padding: 4px 0; border-top: 1px solid var(--border); }\n  .settings-row-label { color: var(--text); font-weight: 650; }\n  .settings-row-label-en { margin-left: 4px; color: var(--text-soft); font-size: 10px; font-weight: 500; }\n  .settings-language-select { min-width: 112px; height: 28px; padding: 3px 22px 3px 7px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; font-size: 11px; }\n  .settings-language-select:focus { outline: 2px solid color-mix(in srgb, var(--accent) 42%, transparent); outline-offset: 0; border-color: var(--accent); }\n  .settings-source { padding: 8px 0 4px; border-top: 1px solid var(--border); }\n  .settings-source-title { color: var(--text); font-weight: 650; }\n  .settings-source-status { margin-top: 3px; }\n  .settings-source-hint { margin-top: 5px; color: var(--text-soft); }\n  .settings-info { display: grid; gap: 4px; margin-top: 8px; padding: 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text-soft); }\n  .settings-info-title { color: var(--text); font-weight: 650; }\n  .settings-info-hint { margin-top: 3px; color: var(--text-soft); }\n  .settings-list { margin: 6px 0 0; padding-left: 18px; }\n  .settings-list li + li { margin-top: 3px; }\n  .capability-table { display: grid; gap: 4px; margin-top: 6px; }\n  .capability-row { display: grid; grid-template-columns: minmax(70px, .8fr) minmax(0, 1.2fr); gap: 8px; padding: 4px 0; border-top: 1px solid var(--border); }\n  .capability-row span:first-child { color: var(--text); font-weight: 600; }\n  .capability-row span:last-child { color: var(--text-soft); }\n  .settings-section > .settings-source,\n  .settings-section > .settings-info,\n  .settings-section > .settings-help,\n  .settings-section > .settings-row { margin-top: 0; padding: 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); }\n  .settings-section > * + * { margin-top: 6px; }\n  .settings-section > .settings-row { min-height: 34px; border-top: 1px solid var(--border); }\n  .settings-section > .settings-help { padding-top: 8px; border-top: 1px solid var(--border); }\n  .settings-version-value { color: var(--text); font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; }\n  .settings-link-row { display: flex; flex-wrap: wrap; gap: 5px 12px; margin-top: 7px; }\n  .settings-link-row a { color: var(--accent); text-underline-offset: 2px; }\n  .settings-provider { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border); }\n  .settings-provider-title { color: var(--text); font-weight: 650; }\n  .settings-provider-status-line { margin-top: 3px; color: var(--text-soft); font-size: 10px; }\n  .settings-provider-input { width: 100%; min-width: 0; height: 28px; margin-top: 6px; padding: 4px 7px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--text); font: inherit; font-size: 11px; }\n  .settings-provider-input:focus { outline: 2px solid color-mix(in srgb, var(--accent) 42%, transparent); outline-offset: 0; border-color: var(--accent); }\n  .settings-provider-persist { display: flex; align-items: center; gap: 6px; margin-top: 6px; color: var(--text-soft); font-size: 10px; cursor: pointer; }\n  .settings-provider-persist input { width: 13px; height: 13px; margin: 0; accent-color: var(--accent); }\n  .settings-provider-actions { display: flex; gap: 5px; margin-top: 6px; }\n  .settings-provider-actions .btn { min-height: 27px; font-size: 11px; }\n  .settings-provider-status { min-height: 17px; margin-top: 5px; color: var(--text-soft); }\n  .settings-provider-status.success { color: var(--up); }\n  .settings-provider-status.error { color: var(--danger); }\n  .settings-provider-note { margin-top: 4px; color: var(--text-soft); font-size: 10px; }\n  .source-intro { padding: 1px 0 9px; border-bottom: 1px solid var(--border); color: var(--text-soft); }\n  .source-intro strong { display: block; margin-bottom: 2px; color: var(--text); font-weight: 650; }\n  .source-autoload { margin: 8px 0 2px; padding: 8px 9px; border-left: 3px solid var(--accent); background: color-mix(in srgb, var(--accent) 7%, var(--bg)); color: var(--text-soft); }\n  .source-autoload strong { display: block; margin-bottom: 2px; color: var(--text); font-weight: 650; }\n  .settings-disclosure { margin-top: 3px; background: transparent; }\n  .settings-disclosure > summary { padding: 5px 0; color: var(--text-soft); font-weight: 600; cursor: pointer; }\n  .settings-disclosure > summary::marker { color: var(--text-soft); }\n  .settings-disclosure-.dsh-kline-view-body { padding: 4px 0 7px; border-top: 1px solid var(--border); }\n  .settings-disclosure .capability-table { margin-top: 4px; }\n  .settings-help { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border); }\n  .help-popover { position: absolute; z-index: 45; right: 0; top: calc(100% + 6px); display: none; width: min(330px, calc(100vw - 28px)); padding: 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); box-shadow: var(--shadow); color: var(--text-soft); font-size: 11px; line-height: 1.6; }\n  .settings-help .help-popover { position: static; display: block; width: auto; padding: 0; border: 0; box-shadow: none; }\n  .help-popover h3 { margin: 0 0 7px; color: var(--text); font-size: 13px; }\n  .help-popover p { margin: 7px 0; }\n  .help-popover a { color: var(--accent); }\n  .help-popover .help-version { padding-top: 7px; border-top: 1px solid var(--border); }\n  .help-examples { display: grid; gap: 4px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border); }\n  .help-examples code { display: block; padding: 4px 6px; border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; }\n  .indicator-heading { font-size: 12px; font-weight: 700; margin: 2px 0 7px; }\n  .indicator-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 10px; }\n  .indicator-choice { display: flex; align-items: center; gap: 6px; min-height: 25px; cursor: pointer; font-size: 12px; }\n  .indicator-choice input { width: 14px; height: 14px; margin: 0; accent-color: var(--accent); }\n  .indicator-choice .indicator-note { color: var(--text-soft); font-size: 10px; }\n  .indicator-config { display: grid; grid-template-columns: 1fr 1fr; gap: 7px 8px; margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--border); }\n  .indicator-field { display: grid; gap: 3px; font-size: 10px; color: var(--text-soft); }\n  .indicator-field input { width: 100%; height: 27px; padding: 4px 6px; border: 1px solid var(--border); border-radius: 4px; color: var(--text); background: var(--bg-soft); font: inherit; }\n  .indicator-apply { display: flex; justify-content: flex-end; gap: 6px; margin-top: 10px; }\n  #klineChart { width: 100%; min-width: 280px; height: 344px; background: var(--bg); }\n  .chart-wrap { --chart-right-gutter: 48px; position: relative; min-width: 280px; overflow: hidden; border-bottom: 1px solid var(--border); }\n  .chart-wrap::after { content: \"\"; position: absolute; z-index: 8; top: 0; bottom: 0; right: var(--chart-right-gutter); width: 1px; background: var(--border); pointer-events: none; }\n  .chart-meta { display: grid; gap: 2px; min-height: 42px; padding: 5px 12px 4px; border-bottom: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 12px; font-variant-numeric: tabular-nums; overflow: hidden; }\n  .chart-meta-row { display: flex; align-items: baseline; gap: 10px; min-width: max-content; white-space: nowrap; }\n  .chart-meta-row[hidden] { display: none; }\n  .chart-meta-label { color: var(--text-soft); }\n  .chart-meta-value { color: var(--text); }\n  .chart-meta-indicator { display: inline-flex; align-items: baseline; gap: 3px; }\n  .chart-meta-indicator strong { font-weight: 500; }\n  .key-level-plan { padding: 5px 0; }\n  .key-level-plan[hidden] { display: none; }\n  .key-level-plan-head { display: grid; gap: 2px; margin-bottom: 7px; }\n  .key-level-plan-title { color: var(--text); font-size: 12px; font-weight: 750; }\n  .key-level-plan-note { color: var(--text-soft); font-size: 10px; }\n  .key-level-plan-cards { display: grid; gap: 5px; }\n  .key-level-card { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 7px; padding: 7px; border: 1px solid var(--border); border-radius: 5px; background: var(--bg); }\n  .key-level-card-main { display: grid; gap: 2px; min-width: 0; }\n  .key-level-card-title { color: var(--text); font-size: 11px; font-weight: 700; }\n  .key-level-card-price { color: var(--text); font-size: 13px; font-weight: 750; font-variant-numeric: tabular-nums; }\n  .key-level-card-detail { color: var(--text-soft); font-size: 10px; line-height: 1.3; }\n  .key-level-card.support .key-level-card-price { color: var(--success); }\n  .key-level-card.resistance .key-level-card-price, .key-level-card.stop .key-level-card-price { color: var(--danger); }\n  .key-level-card.breakout .key-level-card-price { color: var(--warn); }\n  .key-level-card.target .key-level-card-price { color: var(--info); }\n  .key-level-card-action { min-height: 26px; padding: 2px 6px; font-size: 10px; }\n  .session-guide-layer { position: absolute; z-index: 3; inset: 0 var(--chart-right-gutter, 96px) 0 0; overflow: hidden; pointer-events: none; }\n  .session-guide-divider { position: absolute; top: 0; bottom: 0; border-left: 1px dashed color-mix(in srgb, var(--text-soft) 58%, transparent); }\n  .session-guide-label { position: absolute; padding: 1px 4px; border-radius: 3px; background: color-mix(in srgb, var(--bg) 92%, transparent); color: var(--text-soft); font-size: 10px; font-variant-numeric: tabular-nums; white-space: nowrap; }\n  .session-guide-label.start { transform: translateX(0); }\n  .session-guide-label.end { transform: translateX(-100%); }\n  .price-alert-layer { position: absolute; z-index: 4; inset: 0 var(--chart-right-gutter, 96px) 0 0; pointer-events: none; overflow: hidden; }\n  .price-alert-line { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--warn); }\n  .price-alert-line span { position: absolute; top: -15px; right: 4px; max-width: 185px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 1px 4px; border-radius: 2px; background: var(--warn); color: #fff; font-size: 10px; }\n  .canvas-resizer {\n    position: relative; height: 14px; margin: 0; border-top: 1px solid var(--border);\n    background: var(--bg); cursor: ns-resize; touch-action: none; user-select: none;\n  }\n  .canvas-resizer::before {\n    content: \"\"; position: absolute; left: 50%; top: 5px; width: 32px; height: 2px;\n    transform: translateX(-50%); border-radius: 2px; background: var(--text-soft); opacity: .72;\n  }\n  .canvas-resizer:hover::before, .canvas-resizer.dragging::before { background: var(--accent); opacity: 1; }\n  .canvas-resizer:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }\n  .settings-height-control { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 8px 0; }\n  #canvasHeightStatus { color: var(--text-soft); }\n  #canvasAutoHeightBtn:disabled { opacity: .45; cursor: default; }\n  .chart-status {\n    position: absolute; top: 6px; right: calc(var(--chart-right-gutter, 96px) + 8px); font-size: 11px; color: var(--text-soft);\n    background: var(--bg); padding: 1px 6px; border-radius: 4px; border: 1px solid var(--border);\n    pointer-events: none; display: none;\n  }\n  .source-handoff-status { display:flex; align-items:center; gap:8px; padding:6px 10px; border-bottom:1px solid var(--border); font-size:11px; line-height:1.5; color:var(--text-soft); }\n  .source-handoff-status[hidden] { display:none; }\n  .source-handoff-status[data-phase=\"blocked\"] { color:var(--accent); }\n  .source-handoff-status[data-phase=\"aligned\"] { color:var(--text-soft); }\n  .source-handoff-status span { flex:1; min-width:0; overflow-wrap:anywhere; }\n  .source-handoff-status button { flex:0 0 auto; font-size:11px; }\n  .chart-loading-overlay {\n    position: absolute; z-index: 14; inset: 0; display: flex; align-items: center; justify-content: center;\n    background: color-mix(in srgb, var(--bg) 72%, transparent); pointer-events: none;\n  }\n  .chart-loading-overlay[hidden] { display: none; }\n  .chart-loading-card {\n    display: flex; align-items: center; gap: 9px; min-width: 150px; max-width: min(320px, calc(100% - 32px));\n    padding: 10px 14px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg);\n    box-shadow: var(--shadow); color: var(--text); font-size: 12px; font-weight: 650;\n  }\n  .chart-loading-spinner { width: 16px; height: 16px; flex: 0 0 auto; border: 2px solid var(--border); border-top-color: var(--accent); border-radius: 50%; animation: ticker-spin .7s linear infinite; }\n  .chart-loading-overlay.complete { background: transparent; }\n  .chart-loading-overlay.complete .chart-loading-spinner { border: 0; animation: none; }\n  .chart-loading-overlay.complete .chart-loading-spinner::before { content: \"\\2713\"; color: var(--success); font-size: 17px; line-height: 16px; }\n  .chart-loading-overlay.failed { background: color-mix(in srgb, var(--bg) 82%, transparent); }\n  .chart-loading-overlay.failed .chart-loading-spinner { border: 0; animation: none; }\n  .chart-loading-overlay.failed .chart-loading-spinner::before { content: \"!\"; color: var(--danger); font-size: 17px; line-height: 16px; }\n  .percent-axis {\n    display: block; position: absolute; top: 0; right: 0; z-index: 4;\n    width: var(--chart-right-gutter, 96px); box-sizing: border-box;\n    background: color-mix(in srgb, var(--bg) 96%, transparent);\n    pointer-events: none; font-size: 12px; line-height: 1.2; font-variant-numeric: tabular-nums;\n  }\n  .percent-axis.visible { display: block; }\n  .percent-axis-title { position: absolute; top: 16px; right: 4px; color: var(--text-soft); font-size: 10px; }\n  .percent-tick, .mirror-axis-tick { position: absolute; right: 4px; transform: translateY(-50%); padding: 0 1px; background: var(--bg); font-size: 12px; line-height: 1.2; white-space: nowrap; }\n  .mirror-axis-tick { color: var(--text-soft); }\n  .percent-tick.up { color: var(--up); }\n  .percent-tick.down { color: var(--down); }\n  .percent-tick.flat { color: var(--text-soft); }\n  .cards {\n    display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 12px;\n    border-bottom: 1px solid var(--border);\n  }\n  .card {\n    flex: 1 1 110px; min-width: 110px; padding: 8px 10px;\n    background: var(--bg-soft); border: 1px solid var(--border); border-radius: 8px;\n  }\n  .card .k { font-size: 11px; color: var(--text-soft); }\n  .card .v { font-size: 16px; font-weight: 600; margin-top: 2px; }\n  .card .v.down { color: var(--down); }\n  .card .v.up { color: var(--up); }\n  .tables { padding: 10px 12px; border-bottom: 1px solid var(--border); max-height: 220px; overflow-y: auto; }\n  .tables .t-title { font-size: 12px; color: var(--text-soft); margin-bottom: 4px; }\n  table.t { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 12px; }\n  table.t th, table.t td { border: 1px solid var(--border); padding: 4px 8px; text-align: left; }\n  table.t th { background: var(--bg-soft); font-weight: 600; }\n  #rangeBanner {\n    position: absolute; left: 50%; transform: translateX(-50%); top: 10px;\n    display: flex; align-items: flex-start; gap: 8px; width: max-content; max-width: calc(100% - 24px);\n    padding: 7px 9px 7px 10px;\n    background: var(--bg); border: 1px solid var(--accent); border-radius: 8px;\n    box-shadow: var(--shadow); z-index: 5; font-size: 12px; line-height: 1.35;\n  }\n  #rangeBanner #rangeText { flex: 0 1 auto; min-width: 0; color: var(--text); }\n  .selection-banner-header { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 5px; padding-right: 22px; }\n  .selection-banner-title { min-width: 0; max-width: 112px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 700; }\n  .selection-banner-state { color: var(--text-soft); font-size: 11px; white-space: nowrap; }\n  .selection-banner-context { margin-top: 1px; color: var(--text-soft); font-size: 11px; font-variant-numeric: tabular-nums; line-height: 1.2; }\n  .selection-candle-values {\n    display: grid; grid-template-columns: 3em max-content; column-gap: 8px; row-gap: 0;\n    width: max-content; margin: 3px 0 0; padding-top: 3px; border-top: 1px solid var(--border);\n    font-variant-numeric: tabular-nums;\n  }\n  .selection-candle-value { display: contents; }\n  .selection-candle-values dt, .selection-candle-values dd { font-size: 11px; }\n  .selection-candle-values dt { grid-column: 1; min-width: 0; color: var(--text-soft); line-height: 1.18; }\n  .selection-candle-values dd { grid-column: 2; margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--text); font-weight: 650; line-height: 1.18; text-align: right; }\n  .selection-candle-values dd.up { color: var(--up); }\n  .selection-candle-values dd.down { color: var(--down); }\n  .selection-banner-summary { margin-top: 4px; color: var(--text); font-variant-numeric: tabular-nums; }\n  .selection-banner-actions { position: absolute; top: 6px; right: 6px; display: flex; flex: 0 0 auto; align-items: center; }\n  .selection-banner-actions .btn { min-width: 0; height: 28px; padding-inline: 8px; }\n  .selection-banner-actions .selection-dismiss { width: 22px; min-width: 22px; height: 22px; padding: 0; border: 0; background: transparent; color: var(--text-soft); font-size: 20px; line-height: 1; }\n  .selection-banner-actions .selection-dismiss:hover { background: var(--bg-soft); color: var(--text); }\n  #rangeBanner[data-selection-kind=\"range\"] {\n    align-items: center; width: auto; max-width: calc(100% - 24px); padding: 7px 8px 7px 11px;\n  }\n  #rangeBanner[data-selection-kind=\"range\"] .selection-banner-title { max-width: none; }\n  #rangeBanner[data-selection-kind=\"range\"] #rangeText { overflow: hidden; }\n  .selection-range-copy { overflow: hidden; white-space: nowrap; font-variant-numeric: tabular-nums; }\n  .selection-range-copy strong { font-size: 12px; font-weight: 700; }\n  .selection-range-copy span { color: var(--text-soft); }\n  #rangeBanner[data-selection-kind=\"range\"] .selection-banner-actions { position: static; flex-direction: row; gap: 3px; }\n  #rangeBanner[data-selection-kind=\"range\"] .selection-banner-actions .btn { padding-inline: 8px; }\n  .range-stats-card {\n    position: absolute; z-index: 6; top: 10px; left: 50%; width: max-content; min-width: 190px; max-width: calc(100% - 24px);\n    padding: 9px 10px 10px; transform: translateX(-50%);\n    border: 1px solid var(--accent); border-radius: 8px; background: var(--bg); box-shadow: var(--shadow);\n    font-variant-numeric: tabular-nums;\n  }\n  .range-stats-card[hidden] { display: none; }\n  .range-stats-card .selection-banner-header { padding-right: 24px; }\n  .range-stats-card .selection-candle-values { grid-template-columns: 4em max-content; }\n  .range-stats-card .selection-candle-values dd { max-width: min(250px, calc(100vw - 106px)); }\n  @media (max-width: 390px) {\n    #rangeBanner { width: min(304px, calc(100% - 16px)); }\n    .selection-banner-actions .btn { padding-inline: 7px; }\n  }\n  .alert-menu-wrap { position: relative; }\n  .alert-popover, .chart-context-menu {\n    display: none; position: absolute; z-index: 22; border: 1px solid var(--border); border-radius: 6px;\n    background: var(--bg); box-shadow: var(--shadow); color: var(--text);\n  }\n  .alert-popover.open, .chart-context-menu.open { display: block; }\n  .alert-popover { top: calc(100% + 5px); right: 0; width: 248px; padding: 8px; }\n  .alert-scope-note { margin-bottom: 7px; color: var(--text-soft); font-size: 10px; line-height: 1.45; }\n  .alert-fields { display: grid; grid-template-columns: 1fr 1fr auto; gap: 5px; }\n  .alert-fields input { min-width: 0; height: 28px; padding: 4px 6px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; font-size: 11px; }\n  .alert-list { max-height: 150px; margin-top: 7px; overflow-y: auto; }\n  .alert-empty { padding: 5px 1px; color: var(--text-soft); font-size: 11px; }\n  .alert-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px; align-items: center; padding: 5px 1px; border-top: 1px solid var(--border); font-size: 11px; }\n  .alert-item-main { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n  .chart-context-menu { min-width: 142px; padding: 4px; }\n  .chart-context-menu button { display: block; width: 100%; min-height: 30px; padding: 5px 8px; border: 0; border-radius: 4px; background: transparent; color: var(--text); text-align: left; cursor: pointer; font: inherit; font-size: 12px; }\n  .chart-context-menu button:hover { background: var(--bg-soft); }\n  .compare-menu-wrap, .drawing-menu-wrap { position: relative; }\n  .compare-popover, .drawing-popover { display: none; position: absolute; z-index: 22; top: calc(100% + 5px); right: 0; width: 270px; padding: 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); box-shadow: var(--shadow); }\n  .drawing-workbench { display: none; position: static;\n    width: min(100%, 640px); max-height: min(30dvh, 280px); overflow-y: auto; overscroll-behavior: contain;\n    grid-template-columns: minmax(0, 1fr); gap: 7px; margin-top: 7px; padding: 8px 0 2px; border-top: 1px solid var(--border);\n    background: var(--bg); font-size: 13px; }\n  .drawing-workbench.open { display: grid; }\n  .workbench-close { width: 28px; min-width: 28px; height: 28px; padding: 0; font-size: 19px; line-height: 1; }\n  .drawing-workbench #clearBtn { margin-left: auto; color: var(--danger); }\n  .workbench-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 210px)); gap: 7px; }\n  .workbench-primary-row { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; min-width: 0; }\n  .workbench-main-grid { flex: 0 1 170px; min-width: 140px; }\n  .workbench-main-grid.no-fields { display: none; }\n  .workbench-main-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 8px; }\n  .workbench-field { display: grid; gap: 4px; min-width: 0; color: var(--text-soft); font-size: 12px; }\n  .workbench-field[hidden] { display: none; }\n  .workbench-field input, .workbench-field select { min-width: 0; width: 100%; height: 28px; padding: 3px 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--text); font: inherit; font-size: 13px; }\n  .workbench-advanced, .workbench-saved { color: var(--text-soft); font-size: 12px; }\n  .workbench-advanced summary, .workbench-saved summary { width: fit-content; cursor: pointer; }\n  .workbench-advanced .workbench-grid { margin-top: 7px; }\n  .workbench-controls { display: flex; align-items: center; flex-wrap: wrap; flex: 1 1 350px; gap: 7px; min-width: 0; }\n  .workbench-advanced { flex: 1 0 100%; }\n  .workbench-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }\n  .workbench-actions .btn { min-height: 28px; padding: 2px 8px; font-size: 12px; }\n  .workbench-actions button:disabled { opacity: .45; cursor: not-allowed; }\n  .workbench-status { color: var(--text-soft); font-size: 11px; line-height: 1.35; }\n  .workbench-status:empty, #workbenchAnchors:empty { display: none; }\n  .workbench-result-column { display: grid; align-content: start; gap: 5px; min-width: 0; }\n  .workbench-result-column:has(> .workbench-candidate-list[hidden]) { align-content: start; }\n  #workbenchAnchors { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }\n  #drawingWorkbench:not(.manual-editing) #workbenchAnchors { display: none; }\n  #drawingWorkbench.horizontal-mode #workbenchAnchors { display: none; }\n  #workbenchAnchors > strong { grid-column: 1 / -1; color: var(--text-soft); font-size: 11px; font-weight: 600; }\n  .workbench-anchor-entry { padding: 5px 7px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg-soft); }\n  .workbench-anchor-entry .workbench-field { color: var(--text); }\n  .workbench-anchor-entry .workbench-field input { height: 28px; }\n  .workbench-anchor-entry .btn { white-space: nowrap; }\n  .workbench-candidate-list { display: flex; flex-wrap: nowrap; gap: 6px; max-width: 100%; overflow-x: auto; margin: 0; scrollbar-width: thin; }\n  .workbench-candidate-list > .candidate-heading { display: none; }\n  .workbench-candidate-list > button { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; min-width: 0; min-height: 32px; padding: 4px 9px; text-align: left; border-radius: 5px; }\n  .workbench-candidate-list > button.selected { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 7%, var(--bg)); }\n  .workbench-candidate-list .candidate-title { color: var(--text); font-weight: 650; }\n  .workbench-candidate-list .candidate-meta { overflow: hidden; color: var(--text-soft); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }\n  .workbench-saved, .workbench-legacy { grid-column: 1; }\n  .workbench-object-list { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; max-height: 100px; overflow: auto; }\n  .workbench-object-list button { overflow: hidden; max-width: 210px; text-overflow: ellipsis; }\n  .workbench-object-list button.selected { border-color: var(--accent); color: var(--accent); }\n  .compare-popover.open, .drawing-popover.open { display: block; }\n  .compare-fields, .drawing-fields { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px; }\n  .compare-search-wrap { position: relative; min-width: 0; }\n  .compare-search-wrap > input { width: 100%; }\n  .compare-search-wrap .search-results { position: static; margin-top: 3px; max-height: 136px; box-shadow: none; }\n  .compare-fields > .btn { align-self: start; }\n  .drawing-fields { grid-template-columns: minmax(0, 1fr); }\n  .compare-fields input, .drawing-fields input { min-width: 0; height: 28px; padding: 4px 6px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; font-size: 11px; }\n  .compare-presets, .drawing-types { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px; }\n  .compare-presets button, .drawing-types button { min-height: 25px; padding: 3px 6px; font-size: 10px; }\n  .compare-list, .drawing-list { max-height: 130px; margin-top: 7px; overflow-y: auto; }\n  .compare-item, .drawing-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px; align-items: center; padding: 5px 1px; border-top: 1px solid var(--border); font-size: 11px; }\n  .compare-item-main, .drawing-item-main { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n  .compare-hint { margin-top: 7px; color: var(--text-soft); font-size: 10px; line-height: 1.4; }\n  .comparison-legend { display: flex; align-items: center; gap: 5px; min-width: 0; padding: 3px 10px; overflow-x: auto; border-top: 1px solid var(--border); scrollbar-width: thin; white-space: nowrap; }\n  .comparison-legend[hidden] { display: none; }\n  .comparison-legend-label { flex: 0 0 auto; color: var(--text-soft); font-size: 10px; }\n  .comparison-legend-item { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 4px; max-width: 170px; padding: 2px 5px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--text); font: inherit; font-size: 10px; cursor: pointer; }\n  .comparison-legend-item[aria-pressed=\"false\"] { opacity: .48; }\n  .comparison-legend-item .swatch { width: 11px; height: 2px; background: var(--line-color); }\n  .comparison-legend-item .name { overflow: hidden; text-overflow: ellipsis; }\n  .comparison-legend-item .price { color: var(--text-soft); font-variant-numeric: tabular-nums; }\n  .comparison-legend-remove { flex: 0 0 auto; width: 17px; height: 19px; padding: 0; border: 0; background: transparent; color: var(--text-soft); cursor: pointer; }\n  .comparison-legend-remove:hover { color: var(--danger); }\n  .pane-hover-controls { position: absolute; z-index: 12; right: 54px; display: flex; gap: 3px; padding: 2px; border: 1px solid var(--border); border-radius: 5px; background: var(--bg); box-shadow: var(--shadow); }\n  .pane-hover-controls::before { content: attr(data-pane-name); position: absolute; right: calc(100% + 6px); top: 50%; transform: translateY(-50%); max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-soft); font-size: 10px; pointer-events: none; }\n  .pane-hover-controls[hidden] { display: none; }\n  .pane-hover-controls button { position: relative; width: 26px; height: 25px; padding: 0; border: 0; border-radius: 3px; background: transparent; color: var(--text-soft); font: inherit; font-size: 15px; cursor: pointer; }\n  .pane-hover-controls button:hover, .pane-hover-controls button:focus-visible { background: var(--bg-soft); color: var(--text); }\n  .pane-hover-controls button:is(:hover, :focus-visible)::after { content: attr(data-tooltip); position: absolute; z-index: 20; right: 50%; bottom: calc(100% + 8px); transform: translateX(50%); width: max-content; max-width: 130px; padding: 5px 7px; border-radius: 4px; background: #29323e; color: #fff; font-size: 11px; line-height: 1.25; white-space: nowrap; box-shadow: var(--shadow); pointer-events: none; }\n  .collapsed-indicator-pane::after { content: attr(data-pane-caption); position: absolute; z-index: 5; inset: 0; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 11px; font-weight: 600; pointer-events: none; }\n  .pane-hover-controls button:disabled { opacity: .35; cursor: default; }\n  /* MA/VWAP render as native price indicators, sharing KLineChart's exact\n     pane transform while panning, zooming and resizing. */\n  .ma-layer { display: none; }\n  .crosshair-time-label { position: absolute; z-index: 9; bottom: auto; transform: translateX(-50%); padding: 2px 5px; border-radius: 3px; background: var(--text); color: var(--bg); font-size: 10px; font-variant-numeric: tabular-nums; pointer-events: none; white-space: nowrap; }\n  /* Completion belongs to the page that completed it, not the quote header.\n     This small global notice is reserved for failures and stays above the\n     market ticker, where it cannot cover the live price or page navigation. */\n  .activity-notice { position: absolute; z-index: 30; right: 12px; bottom: 40px; display: flex; align-items: center; gap: 8px; max-width: min(360px, calc(100% - 32px)); padding: 8px 11px; border: 1px solid var(--border); border-radius: 6px; background: color-mix(in srgb, var(--bg) 94%, transparent); box-shadow: var(--shadow); color: var(--text); font-size: 12px; font-weight: 650; pointer-events: none; }\n  .activity-notice[hidden] { display: none; }\n  .activity-notice-spinner { display: grid; width: 16px; height: 16px; flex: 0 0 16px; place-items: center; border: 2px solid var(--border); border-top-color: var(--accent); border-radius: 50%; animation: ticker-spin .7s linear infinite; }\n  .activity-notice.complete .activity-notice-spinner, .activity-notice.failed .activity-notice-spinner { border: 0; animation: none; }\n  .activity-notice.complete .activity-notice-spinner::before { content: \"\\\\2713\"; color: var(--success); font-size: 13px; line-height: 1; font-weight: 800; }\n  .activity-notice.failed .activity-notice-spinner::before { content: \"!\"; color: var(--danger); font-size: 13px; line-height: 1; font-weight: 800; }\n  .user-drawing-layer { position: absolute; z-index: 4; inset: 0 var(--chart-right-gutter, 96px) 0 0; pointer-events: none; overflow: hidden; }\n  .user-horizontal-line { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--info); }\n  .user-horizontal-line span { position: absolute; top: -15px; right: 4px; max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 1px 4px; border-radius: 2px; background: var(--info); color: #fff; font-size: 10px; }\n  .drawing-capture-layer { position: absolute; z-index: 8; inset: 0 64px 0 0; display: none; cursor: crosshair; }\n  .drawing-capture-layer.active { display: block; }\n  .level-menu-wrap { position: relative; }\n  .level-popover { display: none; position: absolute; z-index: 22; top: calc(100% + 5px); right: 0; width: 304px; max-height: min(540px, calc(100vh - 150px)); overflow-y: auto; padding: 9px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); box-shadow: var(--shadow); }\n  .level-popover.open { display: block; }\n  .toolbar > .indicator-popover, .toolbar > .level-popover, .toolbar > .alert-popover, .toolbar > .compare-popover {\n    display: none; position: static; width: 100%; max-height: min(30dvh, 280px); overflow-y: auto; overscroll-behavior: contain;\n    margin-top: 7px; padding: 8px 0 2px; border: 0; border-top: 1px solid var(--border); border-radius: 0;\n    background: var(--bg); box-shadow: none; color: var(--text); font-size: 12px;\n  }\n  .toolbar > .indicator-popover.open, .toolbar > .level-popover.open, .toolbar > .alert-popover.open, .toolbar > .compare-popover.open { display: block; }\n  .toolbar > .indicator-popover .indicator-grid { grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 4px 14px; }\n  .toolbar > .indicator-popover .indicator-heading { display: none; }\n  .toolbar > .indicator-popover .indicator-config { grid-template-columns: repeat(auto-fit, minmax(125px, 1fr)); margin-top: 5px; padding-top: 5px; }\n  .toolbar > .level-popover .level-scope-note { display: none; }\n  .toolbar > .level-popover .key-level-plan-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 5px; }\n  .toolbar > .level-popover .key-level-plan-note { display: none; }\n  .toolbar > .level-popover .key-level-plan-cards { display: flex; gap: 6px; overflow-x: auto; }\n  .toolbar > .level-popover .key-level-card { flex: 1 0 165px; min-width: 165px; }\n  .toolbar > .level-popover .level-actions { margin-top: 5px; padding-top: 5px; }\n  .toolbar > .level-popover .level-actions .btn { flex: 0 0 auto; }\n  .toolbar > .level-popover .level-list, .toolbar > .alert-popover .alert-list, .toolbar > .compare-popover .compare-list { max-height: 90px; }\n  .toolbar > .level-popover .level-section-title { margin-top: 5px; }\n  .toolbar > .level-popover:has(#customLevelList .level-empty) #customLevelTitle,\n  .toolbar > .level-popover #customLevelList .level-empty { display: none; }\n  .toolbar > .alert-popover .alert-scope-note { margin-bottom: 5px; }\n  .toolbar > .alert-popover .alert-fields, .toolbar > .compare-popover .compare-fields { max-width: 480px; }\n  .toolbar > .compare-popover .compare-presets, .toolbar > .compare-popover .compare-mode { display: inline-flex; vertical-align: middle; margin: 7px 8px 0 0; }\n  .toolbar > .compare-popover .compare-mode { min-width: 170px; }\n  .level-scope-note { margin-bottom: 8px; color: var(--text-soft); font-size: 10px; line-height: 1.5; }\n  .level-manual-details { margin-top: 7px; border-top: 1px solid var(--border); }\n  .level-manual-details { padding-top: 7px; }\n  .level-manual-details[hidden] { display: none; }\n  .level-add-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 5px; margin-bottom: 6px; }\n  .level-add-row.add-actions { grid-template-columns: minmax(0, 1fr) 60px auto auto; }\n  .level-add-row input, .level-add-row select { min-width: 0; height: 28px; padding: 4px 6px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; font-size: 11px; }\n  .level-add-row .btn { min-height: 28px; padding: 4px 8px; font-size: 11px; }\n  .level-hint { min-height: 16px; margin-bottom: 4px; color: var(--accent); font-size: 10px; }\n  .level-section-title { margin: 8px 0 4px; padding-top: 7px; border-top: 1px solid var(--border); color: var(--text-soft); font-size: 10px; font-weight: 700; }\n  .level-list { max-height: 172px; overflow-y: auto; }\n  .level-empty { padding: 5px 1px; color: var(--text-soft); font-size: 11px; }\n  .level-item { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto; gap: 5px; align-items: center; padding: 4px 0; border-bottom: 1px solid var(--border); }\n  .level-swatch { width: 14px; height: 14px; border-radius: 3px; border: 1px solid rgba(0, 0, 0, .14); cursor: pointer; }\n  .level-swatch:hover { transform: scale(1.15); }\n  .level-fields { display: grid; gap: 3px; min-width: 0; }\n  .level-fields input { min-width: 0; height: 22px; padding: 2px 5px; border: 1px solid var(--border); border-radius: 3px; background: var(--bg-soft); color: var(--text); font: inherit; font-size: 10px; }\n  .level-item-actions { display: flex; gap: 3px; justify-content: flex-end; }\n  .level-item-actions .btn { min-height: 28px; padding: 2px 6px; font-size: 10px; }\n  .level-actions { display: flex; gap: 5px; margin-top: 8px; padding-top: 7px; border-top: 1px solid var(--border); }\n  .level-actions .btn { min-height: 28px; flex: 1; font-size: 11px; }\n  .security-nav { display: flex; align-items: center; gap: 14px; min-height: 42px; padding: 0 12px; border-bottom: 1px solid var(--border); overflow-x: auto; scrollbar-width: none; }\n  .security-nav::-webkit-scrollbar { display: none; }\n  .security-nav-tab { position: relative; flex: 0 0 auto; height: 42px; padding: 0; border: 0; background: transparent; color: var(--text-soft); cursor: pointer; font: inherit; font-size: 12px; font-weight: 650; }\n  .security-nav-tab:hover { color: var(--text); }\n  .security-nav-tab.active { color: var(--text); }\n  .security-nav-tab.active::after { content: \"\"; position: absolute; right: 0; bottom: 0; left: 0; height: 2px; background: var(--accent); }\n  .security-panel[hidden] { display: none; }\n  .insight-panel { min-height: 0; padding: 0 12px 24px; }\n  .insight-source { color: var(--text-soft); font-size: 10px; font-variant-numeric: tabular-nums; white-space: nowrap; }\n  .insight-source.mock { color: var(--warn); }\n  .insight-source-footer { display: flex; align-items: center; justify-content: flex-end; min-height: 32px; margin-top: 18px; padding-top: 9px; border-top: 1px solid var(--border); }\n  .news-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 18px; padding: 13px 0; border-top: 1px solid var(--border); }\n  .news-item:first-child { border-top: 0; }\n  .news-item-title { overflow: hidden; color: var(--text); font-size: 14px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }\n  .news-item-summary { grid-column: 1 / 2; overflow: hidden; color: var(--text-soft); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }\n  .news-meta { align-self: center; color: var(--text-soft); font-size: 10px; font-variant-numeric: tabular-nums; white-space: nowrap; }\n  .news-kind { display: inline-block; min-width: 52px; margin-right: 7px; color: var(--accent); font-size: 10px; font-weight: 700; }\n  .company-content { padding-top: 18px; }\n  .company-section-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 12px; }\n  .company-section-heading h3 { margin: 0; font-size: 15px; font-weight: 750; }\n  .company-section-heading span { color: var(--text-soft); font-size: 10px; }\n  .company-metrics { display: grid; grid-template-columns: repeat(5, minmax(112px, 1fr)); border: 1px solid var(--border); }\n  .company-metric { min-width: 0; padding: 11px 12px; border-right: 1px solid var(--border); }\n  .company-metric:last-child { border-right: 0; }\n  .company-metric-label { display: block; overflow: hidden; color: var(--text-soft); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }\n  .company-metric-value { display: block; overflow: hidden; margin-top: 3px; color: var(--text); font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }\n  .company-metric-value.up { color: var(--up); } .company-metric-value.down { color: var(--down); }\n  .company-detail-section { margin-top: 22px; }\n  .company-detail-section h3 { margin: 0 0 9px; color: var(--text-soft); font-size: 11px; font-weight: 700; }\n  .company-detail-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-top: 1px solid var(--border); border-left: 1px solid var(--border); }\n  .company-detail { display: grid; gap: 3px; min-width: 0; min-height: 58px; padding: 9px 10px; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); }\n  .company-detail-label { overflow: hidden; color: var(--text-soft); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }\n  .company-detail-value { overflow: hidden; color: var(--text); font-size: 12px; font-variant-numeric: tabular-nums; line-height: 1.35; text-overflow: ellipsis; white-space: nowrap; }\n  .company-info-table, .company-data-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }\n  .company-info-table { margin-top: 18px; border: 1px solid var(--border); }\n  .company-info-table th, .company-info-table td { padding: 9px 11px; border: 1px solid var(--border); text-align: left; }\n  .company-info-table th { width: 15%; color: var(--text-soft); background: var(--bg-soft); font-size: 11px; font-weight: 650; }\n  .company-info-table td { width: 35%; font-size: 12px; }\n  .company-description { margin: 18px 0 0; color: var(--text-soft); font-size: 12px; line-height: 1.75; }\n  .company-data-table { border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }\n  .company-data-table th, .company-data-table td { padding: 10px 8px; border-bottom: 1px solid var(--border); text-align: right; white-space: nowrap; }\n  .company-data-table th:first-child, .company-data-table td:first-child { padding-left: 0; text-align: left; }\n  .company-data-table th:last-child, .company-data-table td:last-child { padding-right: 0; }\n  .company-data-table tr:last-child td { border-bottom: 0; }\n  .company-data-table th { color: var(--text-soft); font-size: 10px; font-weight: 650; }\n  .company-data-table td { font-size: 12px; }\n  .company-data-table .up { color: var(--up); } .company-data-table .down { color: var(--down); }\n  .holder-layout { display: grid; grid-template-columns: minmax(220px, 0.72fr) minmax(0, 1.28fr); gap: 24px; align-items: start; }\n  .holder-summary { border-top: 1px solid var(--border); }\n  .holder-summary-row { display: grid; grid-template-columns: minmax(0, 1fr) 68px; gap: 10px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--border); }\n  .holder-summary-name { overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }\n  .holder-summary-track { height: 5px; margin-top: 5px; overflow: hidden; background: var(--bg-soft); }\n  .holder-summary-fill { height: 100%; background: var(--info); }\n  .holder-summary-value { color: var(--text-soft); font-size: 11px; text-align: right; font-variant-numeric: tabular-nums; }\n  .insight-empty { display: grid; min-height: 270px; place-content: center; gap: 6px; padding: 24px; color: var(--text-soft); font-size: 12px; line-height: 1.6; text-align: center; }\n  .insight-empty strong { color: var(--text); font-size: 13px; font-weight: 700; }\n  .insight-empty span { max-width: 320px; }\n  .insight-empty .btn { justify-self: center; margin-top: 8px; }\n  .workspace-refresh-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 0; color: var(--text-soft); font-size: 12px; }\n  .workspace-reload { display: inline-flex; align-items: center; justify-content: center; gap: 7px; }\n  .reload-icon { display: inline-block; width: 14px; height: 14px; flex: 0 0 auto; }\n  .workspace-reload.loading .reload-icon, .market-data-refresh.loading .reload-icon { animation: workspace-reload-spin 1s linear infinite; }\n  @keyframes workspace-reload-spin { to { transform: rotate(360deg); } }\n  @media (prefers-reduced-motion: reduce) { .workspace-reload.loading .reload-icon, .market-data-refresh.loading .reload-icon { animation: none; } }\n  .intelligence-content { display: grid; gap: 18px; padding-top: 16px; }\n  .intelligence-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }\n  .intelligence-heading h3 { margin: 0; color: var(--text); font-size: 15px; font-weight: 750; }\n  .intelligence-heading span { color: var(--text-soft); font-size: 10px; }\n  .intelligence-section { padding-top: 18px; border-top: 1px solid var(--border); }\n  .intelligence-section:first-child { padding-top: 0; border-top: 0; }\n  .intelligence-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border: 1px solid var(--border); }\n  .intelligence-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; min-width: 0; padding: 10px 12px; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); }\n  .intelligence-item:nth-child(2n) { border-right: 0; }\n  .intelligence-item:last-child, .intelligence-item:nth-last-child(2):nth-child(odd) { border-bottom: 0; }\n  .intelligence-item-title { overflow: hidden; color: var(--text); font-size: 12px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }\n  .intelligence-item-value { color: var(--text); font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; }\n  .intelligence-item-detail { grid-column: 1 / -1; overflow: hidden; color: var(--text-soft); font-size: 10px; line-height: 1.45; text-overflow: ellipsis; white-space: nowrap; }\n  .intelligence-item-change.up { color: var(--up); } .intelligence-item-change.down { color: var(--down); }\n  .intelligence-note { margin: 0; color: var(--text-soft); font-size: 11px; line-height: 1.6; }\n  .intelligence-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid var(--border); }\n  .intelligence-metric { min-width: 0; padding: 11px 12px; border-right: 1px solid var(--border); }\n  .intelligence-metric:last-child { border-right: 0; }\n  .intelligence-metric-label { display: block; overflow: hidden; color: var(--text-soft); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }\n  .intelligence-metric-value { display: block; overflow: hidden; margin-top: 4px; color: var(--text); font-size: 17px; font-weight: 750; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }\n  .intelligence-metric-value.up { color: var(--up); } .intelligence-metric-value.down { color: var(--down); }\n  .market-index-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(205px, 1fr)); gap: 7px; }\n  .market-index-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 6px; min-width: 0; min-height: 60px; padding: 8px 10px; border: 1px solid var(--border); border-left: 3px solid var(--border); border-radius: 9px; background: linear-gradient(145deg, color-mix(in srgb, var(--bg-soft) 92%, white), var(--bg-soft)); color: var(--text); cursor: pointer; font: inherit; text-align: left; transition: border-color .14s ease, box-shadow .14s ease, transform .14s ease; }\n  .market-index-card.up { border-left-color: color-mix(in srgb, var(--up) 65%, var(--border)); }\n  .market-index-card.down { border-left-color: color-mix(in srgb, var(--down) 65%, var(--border)); }\n  .market-index-card.unavailable { cursor: default; border-left-color: var(--border); color: var(--text-soft); }\n  .market-index-card.unavailable:hover { border-color: var(--border); box-shadow: none; transform: none; }\n  .market-index-unavailable { align-self: center; color: var(--text-soft); font-size: 12px; font-weight: 650; text-align: right; }\n  .market-index-card.loading { cursor: default; }\n  .market-index-card.loading:hover { border-color: var(--border); box-shadow: none; transform: none; }\n  .market-index-skeleton { display: block; height: 11px; border-radius: 999px; background: var(--border); opacity: .55; }\n  .market-index-skeleton.name { width: 62%; } .market-index-skeleton.price { width: 48px; justify-self: end; }\n  .market-index-skeleton.symbol { width: 45%; } .market-index-skeleton.change { width: 38px; justify-self: end; }\n  .market-index-card:hover { border-color: color-mix(in srgb, var(--accent) 48%, var(--border)); box-shadow: 0 5px 14px color-mix(in srgb, var(--accent) 10%, transparent); transform: translateY(-1px); }\n  .market-index-name { align-self: center; overflow: hidden; font-size: 12px; font-weight: 750; text-overflow: ellipsis; white-space: nowrap; }\n  .market-index-symbol { overflow: hidden; color: var(--text-soft); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }\n  .market-index-price { align-self: center; font-size: 13px; font-weight: 780; font-variant-numeric: tabular-nums; letter-spacing: -.15px; text-align: right; }\n  .market-index-price.up, .market-leader-price.up { color: var(--up); } .market-index-price.down, .market-leader-price.down { color: var(--down); }\n  .market-index-change { align-self: center; font-size: 11px; font-weight: 650; font-variant-numeric: tabular-nums; text-align: right; }\n  .market-index-change.up { color: var(--up); } .market-index-change.down { color: var(--down); }\n  .market-overview-metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); border-radius: 9px; overflow: hidden; }\n  .market-segmented { display: inline-flex; align-items: center; gap: 3px; padding: 3px; border: 1px solid var(--border); border-radius: 7px; background: var(--bg-soft); }\n  .market-segment { min-height: 26px; padding: 3px 9px; border: 0; border-radius: 5px; background: transparent; color: var(--text-soft); cursor: pointer; font: inherit; font-size: 11px; font-weight: 650; }\n  .market-segment:hover { color: var(--text); }\n  .market-segment.active { background: var(--bg); box-shadow: 0 1px 3px color-mix(in srgb, var(--text) 12%, transparent); color: var(--text); }\n  .market-leaderboard { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }\n  #marketWorkspacePanel .market-leaderboard { grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); }\n  .market-leader { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 2px 10px; min-width: 0; min-height: 62px; padding: 10px 11px; border: 1px solid var(--border); border-radius: 9px; background: linear-gradient(145deg, color-mix(in srgb, var(--bg-soft) 92%, white), var(--bg-soft)); color: var(--text); cursor: pointer; font: inherit; text-align: left; transition: border-color .14s ease, box-shadow .14s ease, transform .14s ease; }\n  #marketWorkspacePanel .market-leader { min-height: 54px; padding: 7px 9px; }\n  .market-leader:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: color-mix(in srgb, var(--accent) 5%, var(--bg-soft)); box-shadow: 0 4px 12px color-mix(in srgb, var(--accent) 9%, transparent); transform: translateY(-1px); }\n  .market-section-empty { min-height: 54px; display: grid; place-items: center start; margin: 10px 0 0; padding: 12px; border: 1px dashed var(--border); border-radius: 9px; background: var(--bg-soft); }\n  .market-leader-rank { grid-row: 1 / span 2; align-self: center; color: var(--text-soft); font-size: 11px; font-variant-numeric: tabular-nums; text-align: center; }\n  .market-leader-rank.top { color: var(--accent); font-weight: 750; }\n  .market-leader-name { grid-column: 2; overflow: hidden; font-size: 12px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }\n  .market-leader-price { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; text-align: right; }\n  .market-leader-meta { grid-column: 2; overflow: hidden; color: var(--text-soft); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }\n  .market-leader-change { font-size: 11px; font-variant-numeric: tabular-nums; text-align: right; }\n  .market-leader-change.up { color: var(--up); } .market-leader-change.down { color: var(--down); }\n  .market-open-all { border: 0; background: transparent; color: var(--accent); cursor: pointer; font: inherit; font-size: 11px; }\n  .dragon-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }\n  /* Each side of the dragon-tiger comparison owns one readable card column.\n     Without this override the generic two-column leaderboard nests into a\n     cramped four-column layout in the narrow DSH panel. */\n  .dragon-grid > div > .market-leaderboard { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n  .dragon-grid h4 { margin: 10px 0 -2px; color: var(--text-soft); font-size: 11px; font-weight: 650; }\n  .intelligence-rank-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }\n  .intelligence-rank-item { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; gap: 4px 8px; align-items: center; min-width: 0; min-height: 58px; padding: 9px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-soft); }\n  button.intelligence-rank-item { width: 100%; color: var(--text); cursor: pointer; font: inherit; text-align: left; }\n  button.intelligence-rank-item:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: color-mix(in srgb, var(--accent) 5%, var(--bg-soft)); }\n  .intelligence-rank-index { color: var(--text-soft); font-size: 10px; font-variant-numeric: tabular-nums; text-align: right; }\n  .intelligence-rank-title { overflow: hidden; color: var(--text); font-size: 12px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }\n  .intelligence-flow-track { grid-column: 2 / -1; height: 4px; overflow: hidden; background: color-mix(in srgb, var(--text-soft) 10%, var(--bg)); border-radius: 99px; }\n  .intelligence-flow-fill { height: 100%; min-width: 2px; border-radius: inherit; background: var(--info); }\n  .intelligence-flow-fill.up { background: var(--up); } .intelligence-flow-fill.down { background: var(--down); }\n  .intelligence-rank-value { color: var(--text); font-size: 11px; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }\n  .intelligence-rank-value.up { color: var(--up); } .intelligence-rank-value.down { color: var(--down); }\n  .intelligence-link-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }\n  .intelligence-link { display: grid; gap: 3px; min-width: 0; min-height: 58px; padding: 10px 11px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-soft); color: var(--text); cursor: pointer; font: inherit; text-align: left; }\n  .intelligence-link:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: color-mix(in srgb, var(--accent) 6%, var(--bg-soft)); }\n  .intelligence-link strong, .intelligence-link span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n  .intelligence-link strong { font-size: 12px; } .intelligence-link span { color: var(--text-soft); font-size: 10px; }\n  .company-module { padding-top: 20px; }\n  .company-module:first-child { padding-top: 0; }\n  .company-module-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 0 0 2px; }\n  .company-module-heading h3 { margin: 0; color: var(--text); font-size: 15px; font-weight: 750; }\n  .company-module-heading span { color: var(--text-soft); font-size: 10px; }\n  .company-module .company-content { padding-top: 12px; }\n  .company-module .insight-empty { min-height: auto; place-content: start; padding: 12px 0 0; text-align: left; }\n  .workspace-partial-notice { display: flex; align-items: center; gap: 8px; margin: 12px 0 2px; padding: 9px 11px; border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--border)); border-radius: 8px; background: color-mix(in srgb, var(--accent) 7%, var(--bg)); color: var(--text-soft); font-size: 12px; line-height: 1.45; }\n  .workspace-partial-notice strong { color: var(--text); font-size: 12px; }\n  .err { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--danger); padding: 8px 12px; }\n  .err-message { min-width: 0; overflow-wrap: anywhere; }\n  .err .btn { flex: 0 0 auto; }\n  .market-freshness { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 12px; margin-bottom: 10px; color: var(--text-soft); font-size: 10px; font-variant-numeric: tabular-nums; }\n  .market-freshness-warn { color: var(--warn); font-weight: 650; }\n  .import-dialog { width: min(440px, 100%); padding: 16px; border-radius: 8px; }\n  .import-dialog .group-dialog-title { margin-bottom: 5px; }\n  .import-dialog-hint { margin: 0 0 12px; color: var(--text-soft); font-size: 11px; line-height: 1.55; }\n  .import-dialog-input { height: auto; min-height: 142px; padding: 9px; border-radius: 5px; background: var(--bg-soft); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; line-height: 1.6; resize: vertical; }\n  .import-dialog-preview { max-height: 132px; margin-top: 10px; padding: 8px 9px; overflow-y: auto; border: 1px solid var(--border); border-radius: 5px; background: var(--bg-soft); color: var(--text-soft); font-size: 11px; line-height: 1.6; }\n  .import-dialog-preview[hidden] { display: none; }\n  .import-dialog-preview .ok { color: var(--up); }\n  .import-dialog-preview .warn { color: var(--warn); }\n  .import-dialog-preview .bad { color: var(--danger); }\n  .watchlist-drag-handle { margin-right: 4px; color: var(--text-soft); cursor: grab; font-size: 11px; opacity: .55; }\n  .watchlist-item.dragging { opacity: .45; }\n  .watchlist-item.drop-target { box-shadow: inset 0 2px 0 var(--accent); }\n  .watchlist-batch-actions { display: flex; align-items: center; gap: 5px; padding: 5px 10px; border-bottom: 1px solid var(--border); background: var(--bg-soft); }\n  .watchlist-batch-actions[hidden] { display: none; }\n  .watchlist-batch-count { color: var(--text-soft); font-size: 10px; }\n  .watchlist-batch-actions .btn { min-height: 24px; padding: 2px 7px; font-size: 10px; }\n  .watchlist-batch-actions .watchlist-sort { flex: 1 1 auto; min-width: 0; height: 24px; font-size: 10px; }\n  .group-dialog-backdrop { position: fixed; z-index: 70; inset: 0; display: grid; place-items: center; padding: 16px; background: rgba(12, 17, 25, .35); }\n  .group-dialog-backdrop[hidden] { display: none; }\n  .group-dialog { width: min(320px, 100%); padding: 14px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); box-shadow: var(--shadow); }\n  .group-dialog-title { margin: 0 0 10px; font-size: 14px; }\n  .group-dialog-input { width: 100%; height: 32px; padding: 5px 7px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft); color: var(--text); font: inherit; }\n  .group-dialog-error { min-height: 18px; margin-top: 5px; color: var(--danger); font-size: 11px; }\n  .group-dialog-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 10px; }\n  .welcome-backdrop { position: fixed; z-index: 75; inset: 0; display: grid; place-items: center; padding: 16px; background: rgba(12, 17, 25, .35); }\n  .welcome-backdrop[hidden] { display: none; }\n  .welcome-dialog { position: relative; width: min(410px, 100%); padding: 20px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); box-shadow: var(--shadow); color: var(--text-soft); font-size: 12px; line-height: 1.65; }\n  .welcome-close { position: absolute; top: 8px; right: 8px; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--text-soft); cursor: pointer; font-size: 18px; line-height: 1; }\n  .welcome-close:hover { background: var(--bg-soft); color: var(--text); }\n  .welcome-title { margin: 0 28px 7px 0; color: var(--text); font-size: 17px; font-weight: 750; }\n  .welcome-lead { margin: 0 0 12px; }\n  .welcome-list { display: grid; gap: 6px; margin: 0 0 13px; padding-left: 18px; }\n  .welcome-ftshare { margin-top: 10px; padding: 10px 11px; border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border)); border-radius: 6px; background: color-mix(in srgb, var(--accent) 6%, var(--bg)); }\n  .welcome-ftshare-title { color: var(--text); font-weight: 700; }\n  .welcome-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 16px; }\n  .welcome-actions .btn { min-height: 29px; }\n  /* Embedded hosts (a free-canvas panel, the paper-trading rail) ask for less\n     chrome than the sidebar workspace, and anchor their dialogs to themselves:\n     a viewport-anchored backdrop would cover the whole application. */\n  :host([data-embedded]) .group-dialog-backdrop,\n  :host([data-embedded]) .welcome-backdrop { position: absolute; }\n  /* `chart` = the chart page and nothing else; `chart-search` keeps the symbol\n     search in the workspace bar and hides the rest of it. */\n  :host([data-chrome=\"chart\"]) #securityNav,\n  :host([data-chrome=\"chart-search\"]) #securityNav,\n  :host([data-chrome=\"chart\"]) #marketTicker,\n  :host([data-chrome=\"chart-search\"]) #marketTicker,\n  :host([data-chrome=\"chart\"]) #watchlistRail,\n  :host([data-chrome=\"chart-search\"]) #watchlistRail,\n  :host([data-chrome=\"chart\"]) .workspace-bar,\n  :host([data-chrome=\"chart-search\"]) .brand,\n  :host([data-chrome=\"chart-search\"]) .header-controls { display: none !important; }\n  .interface-toggle { height: 30px; min-width: 32px; padding: 0 8px; font-weight: 600; flex-shrink: 0; }\n  .interface-popover { position: absolute; z-index: 80; top: 45px; right: 12px; width: min(350px, calc(100% - 24px)); max-height: calc(100% - 58px); overflow: auto; padding: 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); box-shadow: var(--shadow); }\n  .interface-popover[hidden], .interface-toggle[hidden], #interfaceFallbackBanner[hidden] { display: none; }\n  .welcome-dialog { max-height: 100%; overflow-y: auto; }\n  .interface-option { display: flex; align-items: flex-start; gap: 8px; padding: 9px 0; cursor: pointer; }\n  .interface-option input { margin-top: 4px; accent-color: var(--accent); }\n  .interface-option small { display: block; color: var(--text-soft); margin-top: 3px; }\n  #viewShell { container-type: inline-size; }\n  @container (max-width: 760px) {\n    .market-index-grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }\n    .timebar { display: flex; }\n    .market-index-card { min-height: 58px; }\n    .market-index-name { grid-column: 1 / -1; }\n    .market-index-price { grid-column: 1; grid-row: 2; text-align: left; }\n    .market-index-change { grid-column: 2; grid-row: 2; }\n    .market-index-symbol { display: none; }\n    .market-data-status { flex-wrap: wrap; }\n    .market-data-status > span { white-space: normal; }\n    .workspace-bar { flex-wrap: nowrap; }\n    .brand { min-width: 0; }\n    .symbol-search { position: relative; top: auto; left: auto; width: auto; margin-left: 0; flex: 1 1 0; min-width: 0; max-width: none; transform: none; }\n    .header-controls { position: static; margin-left: auto; }\n    .toolbar-hint { display: none; }\n    .company-metrics { grid-template-columns: repeat(3, minmax(112px, 1fr)); }\n    .intelligence-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n    .market-overview-metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); }\n    .market-leaderboard { grid-template-columns: 1fr; }\n    .dragon-grid { grid-template-columns: 1fr; gap: 10px; }\n    .intelligence-metric:nth-child(2n) { border-right: 0; }\n    .intelligence-metric:nth-child(-n+2) { border-bottom: 1px solid var(--border); }\n    .intelligence-link-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n    .company-detail-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n    .company-metric:nth-child(3) { border-right: 0; }\n    .company-metric:nth-child(-n+3) { border-bottom: 1px solid var(--border); }\n    .holder-layout { grid-template-columns: 1fr; gap: 18px; }\n  }\n  @container (max-width: 500px) {\n    #rangeControls { flex-wrap: nowrap; }\n    .workbench-main-grid .workbench-field:first-child { width: 158px; }\n    #workbenchPeriodField { width: 90px; }\n    #workbenchPriceField { width: 150px; }\n    .toolbar { padding-inline: 8px; }\n  }\n  @container (max-width: 720px) {\n    .drawing-workbench { width: 100%; max-height: min(30dvh, 280px); padding: 8px 0 2px; }\n    .workbench-tool-row, .workbench-saved, .workbench-legacy, .pattern-workbench { grid-column: 1; }\n    .workbench-tool-row #workbenchTypeField { width: auto; }\n    .workbench-result-column { padding-top: 10px; border-top: 1px solid var(--border); }\n    .pattern-actions #patternScope { flex-basis: 100%; margin-left: 0; }\n  }\n  @container (max-width: 980px) {\n    #viewScroll { padding-left: 0; }\n  }\n  @container (max-width: 480px) {\n    .workspace-bar { flex-wrap: nowrap; gap: 5px; padding: 6px 8px; }\n    .brand-product { display: none; }\n    .symbol-search { flex: 1 1 auto; }\n    .header-controls { gap: 3px; }\n    header.bar {\n      display: grid; grid-template-columns: minmax(0, 1fr) auto;\n      align-items: center; gap: 6px; padding-inline: 8px;\n    }\n    header.bar .row { min-width: 0; flex-wrap: nowrap; gap: 5px; }\n    header.bar .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n    header.bar .chip { padding-inline: 5px; }\n    header.bar .quote { display: grid; grid-template-columns: auto; justify-items: end; gap: 0; }\n    header.bar .close { font-size: 17px; line-height: 1.2; white-space: nowrap; }\n    header.bar .change { font-size: 11px; line-height: 1.2; white-space: nowrap; }\n    header.bar .quote-meta { display: none; }\n    .timebar { padding-inline: 8px; }\n    .toolbar { padding-inline: 8px; }\n    .range-custom-popover { left: 8px; }\n    .brand { min-width: auto; }\n    .brand-product { font-size: 11px; }\n    .security-nav { gap: 15px; padding-inline: 8px; }\n    .insight-panel { padding-inline: 8px; }\n    .company-metrics { grid-template-columns: repeat(2, minmax(112px, 1fr)); }\n    .intelligence-grid { grid-template-columns: 1fr; }\n    .intelligence-item { border-right: 0; }\n    .company-detail-grid { grid-template-columns: 1fr; }\n    .intelligence-rank-list { grid-template-columns: 1fr; }\n    .intelligence-rank-item { grid-template-columns: 18px minmax(0, 1fr) auto; gap: 4px 6px; padding: 8px 9px; }\n    .intelligence-link-grid { grid-template-columns: 1fr; }\n    .company-metric { border-bottom: 1px solid var(--border); }\n    .company-metric:nth-child(2n) { border-right: 0; }\n    .company-metric:nth-last-child(-n+1) { border-bottom: 0; }\n    .company-info-table th, .company-info-table td { padding: 8px 7px; }\n    .company-info-table th { width: 23%; }\n    .news-item { gap: 4px 10px; }\n    .news-item-summary { grid-column: 1 / -1; }\n  }\n";
		const VIEW_MARKUP = "\n<div id=\"viewShell\">\n<div id=\"viewScroll\">\n<div id=\"viewContent\">\n<div class=\"workspace-bar\">\n  <div class=\"brand\" id=\"productBrand\" aria-label=\"FtAI K-Line\"><img class=\"brand-logo\" src=\"/dsh-kline/logo.jpg\" alt=\"\" /><span class=\"brand-product\" id=\"brandProduct\">FtAI K-Line</span></div>\n  <div class=\"symbol-search\" id=\"symbolSearch\">\n    <form class=\"symbol-search-form\" id=\"symbolSearchForm\" role=\"search\">\n      <input id=\"symbolSearchInput\" type=\"text\" inputmode=\"text\" lang=\"zh-CN\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\" placeholder=\"搜索代码或名称\" aria-label=\"搜索股票\" aria-describedby=\"symbolSearchEnterHint\" />\n      <button class=\"search-clear\" id=\"symbolSearchClear\" type=\"button\" aria-label=\"清空搜索\">×</button>\n      <span class=\"search-enter-hint\" id=\"symbolSearchEnterHint\" aria-hidden=\"true\">↵</span>\n    </form>\n    <div class=\"search-results\" id=\"searchResults\" role=\"listbox\"></div>\n  </div>\n  <div class=\"header-controls\">\n    <a class=\"btn ftshare-website\" id=\"ftshareHeaderLink\" data-ftshare-entry=\"header\" data-ftshare-destination=\"website\" href=\"https://ftai.chat/ftshare?utm_source=dsh_kline&amp;utm_medium=AI&amp;utm_campaign=dsh&amp;utm_content=header\" target=\"_blank\" rel=\"noopener noreferrer\" title=\"FtShare 官网\" aria-label=\"FtShare 官网\">FtShare</a>\n    <button class=\"btn watchlist-rail-toggle\" id=\"watchlistRailToggle\" type=\"button\" title=\"展开自选侧栏\" aria-label=\"展开自选侧栏\" aria-expanded=\"false\"><span class=\"icon-glyph\" aria-hidden=\"true\"><svg viewBox=\"0 0 24 24\" focusable=\"false\"><path d=\"m12 3.8 2.55 5.17 5.7.83-4.12 4.02.97 5.68L12 16.82l-5.1 2.68.97-5.68L3.75 9.8l5.7-.83L12 3.8Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linejoin=\"round\"/></svg></span></button>\n    <button class=\"btn interface-toggle\" id=\"interfaceBtn\" type=\"button\" aria-haspopup=\"dialog\" aria-expanded=\"false\" aria-controls=\"interfacePopover\" title=\"图表界面 / Chart interface\" aria-label=\"图表界面 / Chart interface\" hidden><span data-i18n=\"interfaceLabel\">UI</span></button>\n    <div class=\"settings-menu-wrap\">\n      <button class=\"btn settings-toggle\" id=\"settingsBtn\" type=\"button\" aria-haspopup=\"dialog\" aria-expanded=\"false\" title=\"设置\" aria-label=\"设置\"><span class=\"icon-glyph\" aria-hidden=\"true\"><svg viewBox=\"0 0 24 24\" focusable=\"false\"><path d=\"M9.8 3.9h4.4l.55 2.02c.4.16.78.38 1.13.65l1.98-.68 2.2 3.8-1.43 1.5c.05.43.05.86 0 1.29l1.43 1.5-2.2 3.8-1.98-.68c-.35.27-.73.49-1.13.65l-.55 2.02H9.8l-.55-2.02a6.8 6.8 0 0 1-1.13-.65l-1.98.68-2.2-3.8 1.43-1.5a6.2 6.2 0 0 1 0-1.29l-1.43-1.5 2.2-3.8 1.98.68c.35-.27.73-.49 1.13-.65L9.8 3.9Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linejoin=\"round\"/><circle cx=\"12\" cy=\"11.83\" r=\"2.65\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\"/></svg></span></button>\n      <div class=\"settings-popover\" id=\"settingsPopover\" role=\"dialog\" aria-label=\"设置 / Settings\" aria-hidden=\"true\">\n        <div class=\"settings-heading\">\n          <div class=\"settings-heading-title\" data-i18n=\"settingsTitle\">设置</div>\n          <button class=\"btn settings-close\" id=\"settingsCloseBtn\" type=\"button\" title=\"关闭设置\" aria-label=\"关闭设置\">&times;</button>\n        </div>\n        <div class=\"settings-menu-list\" id=\"settingsMenuList\">\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"overview\" data-i18n=\"settingsMenuOverview\" aria-expanded=\"false\">简介与指引</button>\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"source\" data-i18n=\"dataSource\" aria-expanded=\"false\">数据源</button>\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"ftshare\" data-i18n=\"ftshareConfigMenuTitle\" aria-expanded=\"false\">FTShare 配置</button>\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"updates\" data-i18n=\"versionUpdates\" aria-expanded=\"false\">版本与更新</button>\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"help\" data-i18n=\"help\" aria-expanded=\"false\">帮助</button>\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"feedback\" data-i18n=\"settingsMenuFeedback\" aria-expanded=\"false\">反馈</button>\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"theme\" data-i18n=\"theme\" aria-expanded=\"false\">主题</button>\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"display\" data-i18n=\"settingsMenuDisplay\" aria-expanded=\"false\">图表显示</button>\n          <button class=\"settings-menu-item\" type=\"button\" data-settings-section=\"language\" data-i18n=\"language\" aria-expanded=\"false\">语言</button>\n        </div>\n        <section class=\"settings-section\" id=\"settingsSectionOverview\" hidden>\n          <div class=\"settings-info\">\n            <div class=\"settings-info-title\" data-i18n=\"overviewRoleTitle\">插件如何工作</div>\n            <div data-i18n=\"overviewIntro\">非凸 K 线助手是 dsh 的行情分析插件。dsh 负责理解你的需求，插件负责取数、计算和展示；分析结果会回到对话中。</div>\n            <ol class=\"settings-list\">\n              <li data-i18n=\"overviewStepOne\">在 dsh 对话中提出需求，例如“查看某标的 K 线并分析关键点位”。</li>\n              <li data-i18n=\"overviewStepTwo\">插件加载数据，完成 K 线、技术指标和支撑位/压力位分析。</li>\n              <li data-i18n=\"overviewStepThree\">图表在右侧展示，分析结论在对话中返回；你可以继续切换周期和指标。</li>\n            </ol>\n          </div>\n          <div class=\"settings-info\">\n            <div class=\"settings-info-title\" data-i18n=\"overviewCapabilitiesTitle\">可以做什么</div>\n            <ul class=\"settings-list\">\n              <li data-i18n=\"overviewCapabilityOne\">查看行情与日线、周线、月线等不同周期的 K 线。</li>\n              <li data-i18n=\"overviewCapabilityTwo\">使用 MA、MACD、KDJ、BOLL、RSI、ATR、VWAP 和成交量等指标。</li>\n              <li data-i18n=\"overviewCapabilityThree\">识别并标注支撑位、压力位等关键点位，辅助观察趋势和价格区间。</li>\n              <li data-i18n=\"overviewCapabilityFour\">进行区间统计、标的对比、自选、预警和画线。</li>\n              <li data-i18n=\"overviewCapabilityFive\">默认使用 FTShare，也支持其他数据源提供行情数据。</li>\n            </ul>\n          </div>\n          <div class=\"settings-info\">\n            <div class=\"settings-info-title\" data-i18n=\"overviewStartTitle\">开始使用</div>\n            <div data-i18n=\"overviewStart\">在 dsh 对话中直接提出需求，或在顶部搜索栏检索标的；选中后即可查看图表。</div>\n          </div>\n          <div class=\"settings-info\">\n            <div class=\"settings-info-title\" data-i18n=\"localDataTitle\">本机数据</div>\n            <div data-i18n=\"localDataDescription\">自选、分组、画线和价格标记保存在当前浏览器。你可以导出备份，或在另一台设备导入。</div>\n            <div class=\"settings-provider-actions\"><button class=\"btn\" id=\"exportLocalDataBtn\" type=\"button\" data-i18n=\"exportLocalData\">导出本机数据</button><button class=\"btn\" id=\"importLocalDataBtn\" type=\"button\" data-i18n=\"importLocalData\">导入本机数据</button><input id=\"importLocalDataInput\" type=\"file\" accept=\"application/json,.json\" hidden /></div>\n            <div class=\"settings-provider-status\" id=\"localDataStatus\" role=\"status\" aria-live=\"polite\"></div>\n          </div>\n        </section>\n        <section class=\"settings-section\" id=\"settingsSectionSource\" hidden>\n          <div class=\"source-intro\"><strong data-i18n=\"sourceIntroTitle\">数据源简介</strong><span data-i18n=\"sourceIntro\">未配置 FTShare Key 时，A 股可尝试 BaoStock，港美股可尝试腾讯免费日 K；分钟 K、新闻等按接口和权限提供。</span></div>\n          <div class=\"settings-info\"><div class=\"settings-info-title\" id=\"settingsCurrentChartTitle\">当前图数据</div><div id=\"settingsSourceStatus\"></div></div>\n          <div class=\"source-autoload\"><strong data-i18n=\"sourceAutoloadTitle\">自动使用已有的 FTShare Key</strong><span data-i18n=\"sourceAutoload\">dsh_kline 每次启动都会先复用当前 DSH 服务可读取的 Key；若没有，再使用本插件此前保存到本机的 Key。Key 不会显示或上传。</span></div>\n          <div class=\"settings-provider\">\n            <div class=\"settings-provider-title\" data-i18n=\"ftshareConfigTitle\">当前连接</div>\n            <div class=\"settings-provider-status-line\" id=\"ftshareAdapterStatus\"></div>\n            <div class=\"settings-provider-note\" id=\"ftshareAdapterHint\"></div>\n            <div class=\"settings-provider-actions\"><button class=\"btn\" id=\"ftshareTestBtn\" type=\"button\" data-i18n=\"checkAvailability\">检测接口可用性</button><button class=\"btn\" id=\"ftshareManageBtn\" type=\"button\" data-i18n=\"changeConfig\">更改配置</button></div>\n            <div class=\"settings-provider-status\" id=\"ftshareTestStatus\" role=\"status\" aria-live=\"polite\"></div>\n          </div>\n        </section>\n        <section class=\"settings-section\" id=\"settingsSectionFtshare\" hidden>\n          <div class=\"settings-info\">\n            <div class=\"settings-info-title\" data-i18n=\"ftshareConfigMenuTitle\">FTShare 配置</div>\n            <div class=\"ftshare-onboarding-links\">\n              <a class=\"btn primary\" id=\"ftshareAccountLink\" data-ftshare-entry=\"settings\" data-ftshare-destination=\"account\" href=\"https://ftai.chat/login?utm_source=dsh_kline&amp;utm_medium=AI&amp;utm_campaign=dsh&amp;utm_content=settings&amp;redirect_uri=https%253A%252F%252Fftai.chat%252Fme%252Fprofile%253Futm_source%253Ddsh_kline%2526utm_medium%253DAI%2526utm_campaign%253Ddsh%2526utm_content%253Dsettings\" target=\"_blank\" rel=\"noopener noreferrer\" data-i18n=\"ftshareAccount\">注册 / 登录</a>\n              <a class=\"btn\" id=\"ftshareWebsiteLink\" data-ftshare-entry=\"settings\" data-ftshare-destination=\"website\" href=\"https://ftai.chat/ftshare?utm_source=dsh_kline&amp;utm_medium=AI&amp;utm_campaign=dsh&amp;utm_content=settings\" target=\"_blank\" rel=\"noopener noreferrer\" data-i18n=\"ftshareWebsite\">FtShare 官网</a>\n            </div>\n            <div data-i18n=\"ftshareConnectSteps\">登录后在账号中心获取 API Key，粘贴到下方连接。已有 Key 可直接填写。</div>\n            <input class=\"settings-provider-input\" id=\"ftshareApiKeyInput\" type=\"password\" autocomplete=\"off\" spellcheck=\"false\" placeholder=\"粘贴 FTSHARE_API_KEY（可选）\" aria-label=\"FTShare API Key\" />\n            <label class=\"settings-provider-persist\"><input id=\"ftsharePersistInput\" type=\"checkbox\" checked /><span data-i18n=\"ftsharePersist\">保存到本机（推荐）</span></label>\n            <div class=\"settings-provider-actions\"><button class=\"btn primary\" id=\"ftshareConfigureBtn\" type=\"button\" data-i18n=\"configureAndTest\">配置并测试</button><button class=\"btn\" id=\"ftshareClearBtn\" type=\"button\" data-i18n=\"clearConfig\">清除</button></div>\n            <div class=\"settings-provider-status\" id=\"ftshareConfigStatus\" role=\"status\" aria-live=\"polite\"></div>\n            <div class=\"settings-provider-note\" data-i18n=\"sourceFreeMode\">注册免费的 FTShare Key 后可使用套餐允许的个股 K 线；分钟 K、新闻等按接口和套餐提供。</div>\n            <div class=\"settings-link-row\"><a data-ftshare-entry=\"settings-docs\" data-ftshare-destination=\"docs\" href=\"https://market.ft.tech/gateway/doc/p/pb8eizu3?utm_source=dsh_kline&amp;utm_medium=AI&amp;utm_campaign=dsh&amp;utm_content=settings-docs\" target=\"_blank\" rel=\"noopener noreferrer\" data-i18n=\"ftshareDocs\">查看 API 文档</a></div>\n          </div>\n        </section>\n        <section class=\"settings-section\" id=\"settingsSectionUpdates\" hidden>\n          <div class=\"settings-info\"><div class=\"settings-info-title\" data-i18n=\"helpVersion\">当前版本</div><div class=\"settings-version-value\">v<span id=\"settingsVersionValue\">__DSH_KLINE_VERSION__</span></div><div class=\"settings-info-hint\" data-i18n=\"updateDescription\">查看当前版本、更新记录和发布说明。</div><div class=\"settings-link-row\"><a href=\"https://github.com/FTShare-Lab/dsh_kline/releases\" target=\"_blank\" rel=\"noopener noreferrer\" data-i18n=\"helpRelease\">查看版本与更新</a><a href=\"https://github.com/FTShare-Lab/dsh_kline/blob/main/CHANGELOG.md\" target=\"_blank\" rel=\"noopener noreferrer\">CHANGELOG</a></div></div>\n        </section>\n        <section class=\"settings-section\" id=\"settingsSectionHelp\" hidden>\n          <div class=\"settings-help\"><div class=\"help-popover\" id=\"helpPopover\" role=\"document\" aria-label=\"使用帮助\"></div></div>\n        </section>\n        <section class=\"settings-section\" id=\"settingsSectionFeedback\" hidden>\n          <div class=\"settings-info\"><div data-i18n=\"feedbackDescription\">遇到问题或有改进建议？欢迎提交反馈。</div><div class=\"settings-link-row\"><a href=\"https://github.com/FTShare-Lab/dsh_kline/issues/new\" target=\"_blank\" rel=\"noopener noreferrer\" data-i18n=\"feedbackOpen\">提交反馈 / Send feedback</a></div><div class=\"settings-info-hint\" data-i18n=\"feedbackPrivacy\">反馈会打开 GitHub，提交内容由你主动填写。</div></div>\n        </section>\n        <section class=\"settings-section\" id=\"settingsSectionTheme\" hidden>\n          <div class=\"settings-row\"><label class=\"settings-row-label\" for=\"themeToggle\"><span data-i18n=\"themeCurrent\">当前主题</span></label><select class=\"settings-language-select\" id=\"themeToggle\" aria-label=\"主题\"><option value=\"host\" data-i18n=\"followHost\">跟随宿主（默认）</option><option value=\"light\" data-i18n=\"themeLight\">浅色</option><option value=\"dark\" data-i18n=\"themeDark\">深色</option></select></div>\n          <div class=\"settings-row\"><label class=\"settings-row-label\" for=\"colorModeToggle\"><span data-i18n=\"settingsPriceColors\">涨跌颜色</span></label><select class=\"settings-language-select\" id=\"colorModeToggle\" aria-label=\"涨跌颜色\"><option value=\"a-share\" data-i18n=\"settingsColorsChina\">红涨绿跌（A股）</option><option value=\"international\" data-i18n=\"settingsColorsGlobal\">绿涨红跌（国际）</option></select></div>\n        </section>\n        <section class=\"settings-section\" id=\"settingsSectionDisplay\" hidden>\n          <div class=\"settings-info\">\n            <div class=\"settings-info-title\" id=\"canvasHeightLabel\">图表高度</div>\n            <div class=\"settings-height-control\"><span id=\"canvasHeightStatus\" role=\"status\">自适应窗口</span><button class=\"btn\" id=\"canvasAutoHeightBtn\" type=\"button\" disabled>恢复自适应</button></div>\n            <div class=\"settings-info-hint\" id=\"canvasHeightHint\">拖动图表底部横条可调整高度，双击横条可恢复自适应。</div>\n          </div>\n        </section>\n        <section class=\"settings-section\" id=\"settingsSectionLanguage\" hidden>\n          <div class=\"settings-row\"><label class=\"settings-row-label\" for=\"languageToggle\"><span data-i18n=\"languageCurrent\">当前语言</span></label><select class=\"settings-language-select\" id=\"languageToggle\" aria-label=\"语言\"><option value=\"host\" data-i18n=\"followHost\">跟随宿主（默认）</option><option value=\"zh\">中文</option><option value=\"en\">English</option></select></div>\n        </section>\n      </div>\n    </div>\n  </div>\n</div>\n<div class=\"workspace-tabbar\" id=\"workspaceTabbar\" hidden>\n  <div class=\"workspace-tabs\" id=\"workspaceTabs\" role=\"tablist\" aria-label=\"Chart workspace tabs\"></div>\n</div>\n<header class=\"bar\">\n  <div class=\"row\">\n    <span class=\"title\" id=\"name\">dsh_kline</span>\n    <span class=\"chip\" id=\"symbolChip\">—</span>\n    <button class=\"watch-current-star\" id=\"watchCurrentBtn\" type=\"button\" aria-label=\"收藏当前标的\" title=\"收藏当前标的\" aria-pressed=\"false\" disabled>\n      <span class=\"icon-glyph\" aria-hidden=\"true\"><svg viewBox=\"0 0 24 24\" focusable=\"false\"><path d=\"m12 3.8 2.55 5.17 5.7.83-4.12 4.02.97 5.68L12 16.82l-5.1 2.68.97-5.68L3.75 9.8l5.7-.83L12 3.8Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linejoin=\"round\"/></svg></span>\n    </button>\n  </div>\n  <div class=\"quote\">\n    <span class=\"close\" id=\"qClose\">--</span>\n    <span class=\"change\" id=\"qChange\">--</span>\n    <span class=\"quote-meta\" id=\"qMeta\"></span>\n  </div>\n</header>\n<div id=\"interfaceFallbackBanner\" class=\"settings-info muted\" role=\"status\" hidden data-i18n=\"interfaceFallback\">当前宿主没有可用的标签接口，暂时使用经典侧栏。</div>\n<div class=\"market-data-status\" id=\"marketDataStatus\" aria-live=\"polite\"></div>\n<nav class=\"security-nav\" id=\"securityNav\" role=\"tablist\" aria-label=\"标的内容\">\n  <button class=\"security-nav-tab active\" id=\"securityTabMarket\" type=\"button\" role=\"tab\" aria-selected=\"true\" aria-controls=\"marketWorkspacePanel\" data-security-tab=\"market\">市场</button>\n  <button class=\"security-nav-tab\" id=\"securityTabChart\" type=\"button\" role=\"tab\" aria-selected=\"false\" aria-controls=\"chartWorkspacePanel\" data-security-tab=\"chart\">图表</button>\n  <button class=\"security-nav-tab\" id=\"securityTabSector\" type=\"button\" role=\"tab\" aria-selected=\"false\" aria-controls=\"sectorWorkspacePanel\" data-security-tab=\"sector\">板块</button>\n  <button class=\"security-nav-tab\" id=\"securityTabNews\" type=\"button\" role=\"tab\" aria-selected=\"false\" aria-controls=\"newsWorkspacePanel\" data-security-tab=\"news\">资讯</button>\n  <button class=\"security-nav-tab\" id=\"securityTabCompany\" type=\"button\" role=\"tab\" aria-selected=\"false\" aria-controls=\"companyWorkspacePanel\" data-security-tab=\"company\">公司</button>\n  <button class=\"security-nav-tab\" id=\"securityTabDragon\" type=\"button\" role=\"tab\" aria-selected=\"false\" aria-controls=\"dragonWorkspacePanel\" data-security-tab=\"dragon\">龙虎榜</button>\n</nav>\n<section class=\"security-panel\" id=\"chartWorkspacePanel\" role=\"tabpanel\" aria-labelledby=\"securityTabChart\" hidden>\n<div class=\"timebar\" id=\"timebar\">\n  <div class=\"timebar-group\" id=\"rangeControls\" role=\"tablist\" aria-label=\"时间范围\">\n    <button class=\"btn\" type=\"button\" data-range=\"1d\">1D</button>\n    <button class=\"btn\" type=\"button\" data-range=\"5d\">5D</button>\n    <button class=\"btn\" type=\"button\" data-range=\"30d\" data-i18n=\"range30d\">30日</button>\n    <button class=\"btn active\" type=\"button\" data-range=\"ytd\" data-i18n=\"rangeYtd\">今年</button>\n    <button class=\"btn\" type=\"button\" data-range=\"1y\" data-i18n=\"range1y\">1年</button>\n    <button class=\"btn\" type=\"button\" data-range=\"5y\" data-i18n=\"range5y\">5年</button>\n    <button class=\"btn\" type=\"button\" data-range=\"custom\" id=\"customRangeBtn\">Custom</button>\n  </div>\n  <span class=\"timebar-divider\" aria-hidden=\"true\"></span>\n  <div class=\"timebar-group\" id=\"intervalControls\" role=\"tablist\" aria-label=\"K 线周期\">\n    <button class=\"btn active\" type=\"button\" data-interval=\"day\">Daily</button>\n    <button class=\"btn\" type=\"button\" data-interval=\"week\">Weekly</button>\n    <button class=\"btn\" type=\"button\" data-interval=\"month\">Monthly</button>\n    <button class=\"btn\" type=\"button\" data-interval=\"quarter\">Quarterly</button>\n    <button class=\"btn\" type=\"button\" data-interval=\"year\">Yearly</button>\n  </div>\n  <div class=\"overflow-menu\" id=\"timebarOverflow\" hidden><button class=\"btn\" id=\"timebarOverflowBtn\" type=\"button\" aria-label=\"更多时间与周期\" aria-expanded=\"false\" aria-controls=\"timebarOverflowPanel\"><svg viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m5 8 5 5 5-5\"/></svg></button><div class=\"overflow-panel\" id=\"timebarOverflowPanel\" role=\"group\" aria-label=\"更多时间与周期\"></div></div>\n  <div class=\"range-custom-popover\" id=\"customRangePopover\" role=\"dialog\" aria-label=\"自定义时间范围\">\n    <input id=\"customRangeStart\" type=\"date\" aria-label=\"开始日期\" />\n    <input id=\"customRangeEnd\" type=\"date\" aria-label=\"结束日期\" />\n    <button class=\"btn primary\" id=\"applyCustomRangeBtn\" type=\"button\">Apply</button>\n  </div>\n</div>\n<div class=\"toolbar\">\n  <div class=\"toolbar-hint\" id=\"toolbarHint\">单击引用 K 线 · 再点选区间 · 点击标记引用分析</div>\n  <div class=\"toolbar-actions\" id=\"toolbarActions\">\n    <div class=\"toolbar-indicators\" role=\"group\" aria-label=\"图表指标\">\n    <div class=\"toolbar-shortcuts\" hidden aria-hidden=\"true\">\n    <button class=\"btn active\" id=\"maBtn\" data-ind=\"ma\">MA</button>\n    <button class=\"btn\" id=\"vwapBtn\" data-ind=\"vwap\">VWAP</button>\n    <button class=\"btn active\" id=\"volBtn\" data-ind=\"vol\">VOL</button>\n    <button class=\"btn active\" id=\"macdBtn\" data-ind=\"macd\">MACD</button>\n    <button class=\"btn\" id=\"kdjBtn\" data-ind=\"kdj\">KDJ</button>\n    <button class=\"btn\" id=\"bollBtn\" data-ind=\"boll\">BOLL</button>\n    </div>\n    <div class=\"indicator-menu-wrap\">\n      <button class=\"btn\" id=\"indicatorMenuBtn\" type=\"button\" aria-expanded=\"false\" aria-controls=\"indicatorPopover\">指标</button>\n      <div class=\"indicator-popover\" id=\"indicatorPopover\" role=\"region\" aria-label=\"指标与参数\">\n        <div class=\"indicator-heading\" id=\"indicatorHeading\">指标</div>\n        <div class=\"indicator-grid\">\n          <label class=\"indicator-choice\"><input id=\"indMa\" type=\"checkbox\" checked /><span>SMA</span><span class=\"indicator-note\" data-i18n=\"maNote\">均线</span></label>\n          <label class=\"indicator-choice\"><input id=\"indVwap\" type=\"checkbox\" /><span>VWAP</span><span class=\"indicator-note\" data-i18n=\"vwapNote\">成交量加权</span></label>\n          <label class=\"indicator-choice\"><input id=\"indVol\" type=\"checkbox\" checked /><span>VOL</span><span class=\"indicator-note\" data-i18n=\"volNote\">万股</span></label>\n          <label class=\"indicator-choice\"><input id=\"indMacd\" type=\"checkbox\" checked /><span>MACD</span><span class=\"indicator-note\" data-i18n=\"macdNote\">动能</span></label>\n          <label class=\"indicator-choice\"><input id=\"indKdj\" type=\"checkbox\" /><span>KDJ</span><span class=\"indicator-note\" data-i18n=\"kdjNote\">随机指标</span></label>\n          <label class=\"indicator-choice\"><input id=\"indBoll\" type=\"checkbox\" /><span>BOLL</span><span class=\"indicator-note\" data-i18n=\"bollNote\">布林带</span></label>\n          <label class=\"indicator-choice\"><input id=\"indRsi\" type=\"checkbox\" /><span>RSI</span><span class=\"indicator-note\" data-i18n=\"rsiNote\">强弱</span></label>\n          <label class=\"indicator-choice\"><input id=\"indAtr\" type=\"checkbox\" /><span>ATR</span><span class=\"indicator-note\" data-i18n=\"atrNote\">波动率</span></label>\n          <label class=\"indicator-choice\"><input id=\"indEma\" type=\"checkbox\" /><span>EMA</span><span class=\"indicator-note\" data-i18n=\"emaNote\">指数均线</span></label>\n        </div>\n        <div class=\"indicator-footer\"><div class=\"indicator-unit\"><span data-i18n=\"volumeUnit\">成交量单位</span><button class=\"btn\" id=\"volumeUnitBtn\" type=\"button\" title=\"切换成交量单位\" aria-label=\"成交量单位：万\">万</button></div><div class=\"indicator-apply\"><button class=\"btn primary\" id=\"indicatorSettingsBtn\" type=\"button\" data-i18n=\"drawingMoreSettings\" aria-expanded=\"false\" aria-controls=\"indicatorSettingsPanel\">设置</button><button class=\"btn primary\" id=\"applyIndicatorBtn\">应用</button></div></div>\n        <div class=\"indicator-settings\" id=\"indicatorSettingsPanel\" hidden>\n        <div class=\"indicator-config\">\n          <label class=\"indicator-field\"><span data-i18n=\"maPeriods\">MA 周期（逗号分隔）</span><input id=\"maPeriodsInput\" inputmode=\"numeric\" value=\"5,10,20,30,60\" /></label>\n          <label class=\"indicator-field\"><span data-i18n=\"emaPeriod\">EMA 周期</span><input id=\"emaPeriodInput\" type=\"number\" min=\"2\" max=\"200\" value=\"20\" /></label>\n          <label class=\"indicator-field\"><span data-i18n=\"volumeMa\">VOL 均线周期</span><input id=\"volumeMaInput\" type=\"number\" min=\"2\" max=\"200\" value=\"5\" /></label>\n          <label class=\"indicator-field\"><span data-i18n=\"bollPeriod\">BOLL 周期</span><input id=\"bollPeriodInput\" type=\"number\" min=\"2\" max=\"200\" value=\"20\" /></label>\n          <label class=\"indicator-field\"><span data-i18n=\"bollStd\">BOLL 标准差</span><input id=\"bollStdInput\" type=\"number\" min=\"0.5\" max=\"5\" step=\"0.1\" value=\"2\" /></label>\n          <label class=\"indicator-field\"><span data-i18n=\"rsiPeriod\">RSI 周期</span><input id=\"rsiPeriodInput\" type=\"number\" min=\"2\" max=\"200\" value=\"14\" /></label>\n          <label class=\"indicator-field\"><span data-i18n=\"atrPeriod\">ATR 周期</span><input id=\"atrPeriodInput\" type=\"number\" min=\"2\" max=\"200\" value=\"14\" /></label>\n        </div>\n        </div>\n        <details class=\"indicator-saved-tools\" aria-label=\"已添加的指标\"><summary data-i18n=\"indicatorAdded\">已添加的指标</summary><div id=\"indicatorSavedObjects\" class=\"workbench-object-list\"></div></details>\n      </div>\n    </div>\n    </div>\n    <div class=\"toolbar-primary\" role=\"group\" aria-label=\"绘图\">\n      <button class=\"btn\" id=\"drawingWorkbenchToggle\" type=\"button\" data-i18n=\"drawingWorkbench\" aria-expanded=\"false\" aria-controls=\"drawingWorkbench\">绘图</button>\n    </div>\n    <div class=\"toolbar-tools\" role=\"group\" aria-label=\"图表工具\">\n    <div class=\"level-menu-wrap\">\n      <button class=\"btn\" id=\"levelMenuBtn\" type=\"button\" aria-haspopup=\"dialog\" aria-expanded=\"false\">点位</button>\n      <div class=\"level-popover\" id=\"levelPopover\" role=\"dialog\" aria-label=\"点位标注\">\n        <div class=\"level-scope-note\" data-i18n=\"levelScope\">参考价位不会自动画线，点击“画线”才会添加到图上。</div>\n        <section class=\"key-level-plan\" id=\"keyLevelPlan\" hidden aria-live=\"polite\"><div class=\"key-level-plan-head\"><span class=\"key-level-plan-title\" id=\"keyLevelPlanTitle\">点位参考</span><span class=\"key-level-plan-note\" id=\"keyLevelPlanNote\"></span></div><div class=\"key-level-plan-cards\" id=\"keyLevelPlanCards\"></div></section>\n        <div class=\"level-actions\"><button class=\"btn primary\" id=\"reanalyzeLevelsBtn\" type=\"button\">重新分析点位</button><button class=\"btn primary\" id=\"manualLevelToggleBtn\" type=\"button\" data-i18n=\"myLevelMarks\" aria-expanded=\"false\" aria-controls=\"manualLevelDetails\">手动添加</button></div>\n        <div class=\"level-manual-details\" id=\"manualLevelDetails\" hidden>\n        <div class=\"level-add-row\"><input id=\"levelPriceInput\" type=\"number\" inputmode=\"decimal\" step=\"0.01\" min=\"0\" placeholder=\"价格（留空取最新价）\" aria-label=\"点位价格\" /><input id=\"levelNameInput\" type=\"text\" maxlength=\"24\" placeholder=\"名称，如 突破位/止损位\" aria-label=\"点位名称\" /></div>\n        <div class=\"level-add-row\">\n          <input id=\"levelNoteInput\" type=\"text\" maxlength=\"40\" placeholder=\"备注（可选）\" aria-label=\"点位备注\" />\n          <select id=\"levelColorSelect\" aria-label=\"点位颜色\"><option value=\"danger\">红</option><option value=\"success\">绿</option><option value=\"warning\">橙</option><option value=\"info\">蓝</option></select>\n          <button class=\"btn primary\" id=\"addLevelBtn\" type=\"button\" title=\"添加手动点位线，与绘图水平线分别管理\">+ 价位线</button>\n          <button class=\"btn\" id=\"addLevelAtCandleBtn\" type=\"button\" title=\"在图表上点选一根 K 线打文本标注\">K线标注</button>\n        </div>\n        <div class=\"level-hint\" id=\"levelPlaceHint\"></div>\n        </div>\n        <div class=\"level-section-title\" id=\"customLevelTitle\">我的自定义点位</div>\n        <div class=\"level-list\" id=\"customLevelList\"></div>\n      </div>\n    </div>\n    <div class=\"alert-menu-wrap\">\n      <button class=\"btn\" id=\"alertMenuBtn\" type=\"button\" aria-haspopup=\"dialog\" aria-expanded=\"false\" title=\"仅在本页打开时检查\">预警</button>\n      <div class=\"alert-popover\" id=\"alertPopover\" role=\"dialog\" aria-label=\"价格预警\">\n        <div class=\"alert-fields\"><input id=\"alertPriceInput\" type=\"number\" inputmode=\"decimal\" step=\"0.01\" placeholder=\"价格\" aria-label=\"预警价格\" /><input id=\"alertNoteInput\" type=\"text\" maxlength=\"32\" placeholder=\"备注（可选）\" aria-label=\"预警备注\" /><button class=\"btn primary\" id=\"addAlertBtn\" type=\"button\">+</button></div>\n        <div class=\"alert-list\" id=\"alertList\"></div>\n      </div>\n    </div>\n    <div class=\"compare-menu-wrap\">\n      <button class=\"btn\" id=\"compareMenuBtn\" type=\"button\" aria-haspopup=\"dialog\" aria-expanded=\"false\">对比</button>\n      <div class=\"compare-popover\" id=\"comparePopover\" role=\"dialog\" aria-label=\"多标的对比\">\n        <div class=\"compare-fields\"><div class=\"compare-search-wrap\"><input id=\"compareSymbolInput\" type=\"text\" maxlength=\"32\" placeholder=\"搜索股票、指数或 ETF\" aria-label=\"对比标的\" autocomplete=\"off\" aria-controls=\"compareSearchResults\" /><div class=\"search-results\" id=\"compareSearchResults\" role=\"listbox\" aria-label=\"对比搜索结果\"></div></div><button class=\"btn primary\" id=\"addCompareBtn\" type=\"button\" aria-label=\"添加对比\">+</button></div>\n        <div class=\"compare-presets\"><button class=\"btn\" type=\"button\" data-compare-symbol=\"000001.XSHG\" data-compare-name=\"上证指数\">上证</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"399001.XSHE\" data-compare-name=\"深证成指\">深成指</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"000300.XSHG\" data-compare-name=\"沪深300\">沪深300</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"000016.XSHG\" data-compare-name=\"上证50\">上证50</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"000905.XSHG\" data-compare-name=\"中证500\">中证500</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"000852.XSHG\" data-compare-name=\"中证1000\">中证1000</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"399006.XSHE\" data-compare-name=\"创业板指\">创业板</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"100.HSI\" data-compare-name=\"恒生指数\">恒生</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"100.NDX\" data-compare-name=\"纳斯达克100\">纳指100</button><button class=\"btn\" type=\"button\" data-compare-symbol=\"100.SPX\" data-compare-name=\"标普500\">标普500</button></div>\n        <div class=\"compare-list\" id=\"compareList\"></div>\n      </div>\n    </div>\n    </div>\n    <div class=\"overflow-menu\" id=\"toolbarOverflow\" hidden><button class=\"btn\" id=\"toolbarOverflowBtn\" type=\"button\" aria-label=\"更多图表工具\" aria-expanded=\"false\" aria-controls=\"toolbarOverflowPanel\"><svg viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m5 8 5 5 5-5\"/></svg></button><div class=\"overflow-panel\" id=\"toolbarOverflowPanel\" role=\"group\" aria-label=\"更多图表工具\"></div></div>\n    <div class=\"drawing-history-actions\" role=\"group\" aria-label=\"绘图历史\">\n      <button class=\"btn\" id=\"drawingUndo\" type=\"button\" title=\"撤销绘图（⌘/Ctrl Z）\" aria-label=\"撤销绘图\" disabled><svg viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M7 4 3 8l4 4M3 8h8a5 5 0 0 1 0 10\"/></svg></button>\n      <button class=\"btn\" id=\"drawingRedo\" type=\"button\" title=\"重做绘图（⌘/Ctrl Shift Z）\" aria-label=\"重做绘图\" disabled><svg viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m13 4 4 4-4 4m4-4H9a5 5 0 0 0 0 10\"/></svg></button>\n    </div>\n    <div class=\"toolbar-zoom\" role=\"group\" aria-label=\"画布缩放\">\n      <button class=\"btn\" id=\"chartZoomOutBtn\" type=\"button\" title=\"缩小画布；不改变K线数据\" aria-label=\"缩小画布\">−</button>\n      <button class=\"btn\" id=\"chartZoomInBtn\" type=\"button\" title=\"放大画布；不改变K线数据\" aria-label=\"放大画布\">＋</button>\n    </div>\n  </div>\n<section class=\"drawing-workbench\" id=\"drawingWorkbench\" aria-label=\"绘图工具\">\n  <div class=\"workbench-tool-row\" id=\"workbenchToolRow\"><label class=\"workbench-field\" id=\"workbenchTypeField\"><span data-i18n=\"drawingTool\">工具</span><select id=\"workbenchType\"><option value=\"horizontal\" data-i18n=\"drawHorizontal\">水平线</option><option value=\"trend\" data-i18n=\"drawTrend\">趋势线</option><option value=\"channel\" data-i18n=\"drawChannel\">平行通道</option><option value=\"rectangle\" data-i18n=\"drawRectangle\">平台框</option><option value=\"fibonacci\" data-i18n=\"drawFibonacci\">斐波那契</option><option value=\"abc\" data-i18n=\"drawAbc\">ABC</option><option value=\"pattern_double_top\" data-i18n=\"drawDoubleTop\">双顶</option><option value=\"pattern_double_bottom\" data-i18n=\"drawDoubleBottom\">双底</option><option value=\"pattern_head_shoulders_top\" data-i18n=\"drawHeadShouldersTop\">头肩顶</option><option value=\"pattern_head_shoulders_bottom\" data-i18n=\"drawHeadShouldersBottom\">头肩底</option><option value=\"pattern_platform\" data-i18n=\"drawPlatformStatus\">平台突破／失效</option><option value=\"nine_count\" data-i18n=\"drawNineCount\">九转计数</option></select></label><span id=\"workbenchIndicatorTitle\" hidden></span><div class=\"workbench-actions\"><button class=\"btn primary\" id=\"workbenchCandidateBtn\" type=\"button\" hidden>绘图</button><button class=\"btn primary\" id=\"workbenchPick\" type=\"button\">手动选点</button><button class=\"btn primary\" id=\"workbenchMoreButton\" type=\"button\" aria-expanded=\"false\">设置</button></div><div class=\"pattern-actions\"><button class=\"btn primary\" id=\"patternAnalyze\" type=\"button\">绘图</button><button class=\"btn primary\" id=\"patternManual\" type=\"button\" hidden>手动选点</button><button class=\"btn primary\" id=\"patternMoreButton\" type=\"button\" aria-expanded=\"false\">设置</button></div><button class=\"btn primary\" id=\"workbenchMultiBtn\" data-i18n=\"multiDraw\" type=\"button\" aria-expanded=\"false\" aria-controls=\"drawingMultiOptions\" title=\"一次绘制多个图形\">多图</button><button class=\"btn\" id=\"clearBtn\" type=\"button\" aria-haspopup=\"dialog\" aria-expanded=\"false\">清除</button><div class=\"overflow-menu\" id=\"workbenchOverflow\" hidden><button class=\"btn\" id=\"workbenchOverflowBtn\" type=\"button\" aria-label=\"更多绘图操作\" aria-expanded=\"false\" aria-controls=\"workbenchOverflowPanel\"><svg viewBox=\"0 0 20 20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m5 8 5 5 5-5\"/></svg></button><div class=\"overflow-panel\" id=\"workbenchOverflowPanel\" role=\"group\" aria-label=\"更多绘图操作\"></div></div><button class=\"btn workbench-close\" id=\"workbenchClose\" type=\"button\" aria-label=\"关闭绘图面板\" title=\"关闭绘图面板\">×</button></div>\n  <div id=\"drawingMultiOptions\" class=\"drawing-multi-options\" hidden role=\"group\" aria-label=\"组合绘图\">\n    <label><input type=\"checkbox\" data-multi-tool=\"horizontal\"> <span data-i18n=\"drawHorizontal\">水平线</span></label><label><input type=\"checkbox\" data-multi-tool=\"trend\"> <span data-i18n=\"drawTrend\">趋势线</span></label><label><input type=\"checkbox\" data-multi-tool=\"fibonacci\"> <span data-i18n=\"drawFibonacci\">斐波那契</span></label><label><input type=\"checkbox\" data-multi-tool=\"abc\" checked> ABC</label><label><input type=\"checkbox\" data-multi-tool=\"channel\" data-direction=\"descending\" checked> <span data-i18n=\"descendingChannel\">下降通道</span></label><label><input type=\"checkbox\" data-multi-tool=\"channel\" data-direction=\"ascending\"> <span data-i18n=\"ascendingChannel\">上升通道</span></label><label><input type=\"checkbox\" data-multi-tool=\"double_bottom\"> <span data-i18n=\"drawDoubleBottom\">双底</span></label><label><input type=\"checkbox\" data-multi-tool=\"double_top\"> <span data-i18n=\"drawDoubleTop\">双顶</span></label><label><input type=\"checkbox\" data-multi-tool=\"head_shoulders_bottom\"> <span data-i18n=\"drawHeadShouldersBottom\">头肩底</span></label><label><input type=\"checkbox\" data-multi-tool=\"platform\"> <span data-i18n=\"drawPlatformStatus\">平台突破／失效</span></label><label><input type=\"checkbox\" data-multi-tool=\"nine_count\"> <span data-i18n=\"drawNineCount\">九转计数</span></label><button class=\"btn primary\" id=\"drawingMultiApply\" data-i18n=\"drawSelected\" type=\"button\">绘制所选</button>\n  </div>\n  <div class=\"clear-popover\" id=\"clearPopover\" role=\"dialog\" aria-label=\"清除当前绘图\"><p class=\"clear-scope\" id=\"clearConfirmText\"></p><div class=\"clear-popover-actions\"><button class=\"btn\" id=\"cancelClearBtn\" type=\"button\" data-i18n=\"clearCancel\">取消</button><button class=\"btn primary\" id=\"confirmClearBtn\" type=\"button\" data-i18n=\"clearConfirmAction\">清空</button></div></div>\n  <section class=\"pattern-workbench\" id=\"patternWorkbench\" hidden aria-label=\"形态与九转\">\n    <div id=\"patternModeTitle\"><strong hidden>自动识别</strong><span class=\"muted\">自动查找近期候选；可手动选点</span></div>\n    <span id=\"patternScope\" class=\"muted\">仅分析已加载的 A／港／美股单日线</span>\n    <div class=\"pattern-options-panel\" id=\"patternOptionsPanel\" hidden><div class=\"pattern-options\"><label><span id=\"patternBarsLabel\" data-i18n=\"observedDailyBars\">观察日线根数</span><input id=\"patternBars\" type=\"number\" min=\"60\" max=\"300\" value=\"240\"></label><label><span data-i18n=\"drawingName\">名称</span><input id=\"patternName\" type=\"text\" maxlength=\"48\" placeholder=\"可选\"></label><label><span data-i18n=\"drawingColor\">颜色</span><select id=\"patternColor\"><option value=\"info\" data-i18n=\"colorBlue\">蓝</option><option value=\"warning\" data-i18n=\"colorOrange\">橙</option><option value=\"danger\" data-i18n=\"colorRed\">红</option><option value=\"success\" data-i18n=\"colorGreen\">绿</option></select></label></div></div>\n    <div id=\"patternResult\" class=\"pattern-result\" aria-live=\"polite\"></div>\n    <div id=\"patternSelectionDetail\" class=\"pattern-selection-detail\" hidden></div>\n    <div id=\"patternStatus\" class=\"workbench-status\" role=\"status\" aria-live=\"polite\"></div>\n  </section>\n  <div class=\"workbench-primary-row\">\n  <div class=\"workbench-grid workbench-main-grid\">\n    <label class=\"workbench-field\" id=\"workbenchPeriodField\"><span data-i18n=\"maDays\">均线天数（2–200）</span><input id=\"workbenchPeriod\" type=\"number\" min=\"2\" max=\"200\" value=\"20\" /></label>\n    <label class=\"workbench-field\" id=\"workbenchPriceField\" hidden><span data-i18n=\"drawingPrice\">价位</span><input id=\"workbenchPrice\" type=\"number\" min=\"0.000001\" step=\"any\" placeholder=\"输入价位或点选 K 线\" /></label>\n  </div>\n  <div class=\"workbench-controls\">\n  <div class=\"workbench-advanced\" id=\"workbenchAdvanced\" hidden><div class=\"workbench-grid\">\n    <label class=\"workbench-field\" id=\"workbenchDeviationField\" hidden><span data-i18n=\"bollWidth\">带宽（越大越宽）</span><input id=\"workbenchDeviation\" type=\"number\" min=\"0.1\" max=\"5\" step=\"0.1\" value=\"2\" /></label>\n    <label class=\"workbench-field\" id=\"workbenchRatiosField\" hidden><span data-i18n=\"drawingRatios\">斐波那契比例（逗号分隔）</span><input id=\"workbenchRatios\" type=\"text\" value=\"0,0.236,0.382,0.5,0.618,0.786,1\" /></label>\n    <label class=\"workbench-field\" id=\"workbenchMidlineField\" hidden><span data-i18n=\"channelMidline\">显示通道中线</span><select id=\"workbenchMidline\"><option value=\"yes\" data-i18n=\"drawingShow\">显示</option><option value=\"no\" data-i18n=\"drawingHide\">隐藏</option></select></label>\n    <label class=\"workbench-field\" id=\"workbenchFillField\" hidden><span data-i18n=\"drawingFill\">平台填充</span><select id=\"workbenchFill\"><option value=\"yes\" data-i18n=\"drawingShow\">显示</option><option value=\"no\" data-i18n=\"drawingHide\">隐藏</option></select></label>\n    <label class=\"workbench-field\"><span data-i18n=\"drawingName\">名称</span><input id=\"workbenchName\" type=\"text\" maxlength=\"48\" placeholder=\"可选\" /></label>\n    <label class=\"workbench-field\"><span data-i18n=\"drawingColor\">颜色</span><select id=\"workbenchColor\"><option value=\"info\" data-i18n=\"colorBlue\">蓝</option><option value=\"warning\" data-i18n=\"colorOrange\">橙</option><option value=\"danger\" data-i18n=\"colorRed\">红</option><option value=\"success\" data-i18n=\"colorGreen\">绿</option></select></label>\n  </div></div>\n  </div>\n  </div>\n  <div class=\"workbench-result-column\"><div id=\"workbenchCandidateList\" class=\"workbench-candidate-list\" hidden></div>\n  <div id=\"workbenchAnchors\"></div>\n  <div class=\"workbench-status\" id=\"workbenchStatus\" role=\"status\" aria-live=\"polite\"></div></div>\n  <details class=\"workbench-saved\"><summary data-i18n=\"savedShapes\">已绘图形</summary><div class=\"workbench-object-list\" id=\"workbenchObjects\" aria-label=\"当前图可编辑对象\"></div></details>\n  <details class=\"workbench-legacy\" hidden><summary data-i18n=\"legacyShapes\">旧版图形（可查看、删除）</summary><div class=\"drawing-list\" id=\"drawingList\"></div></details>\n</section>\n</div>\n<div class=\"source-handoff-status\" id=\"sourceHandoffStatus\" role=\"status\" aria-live=\"polite\" hidden><span id=\"sourceHandoffText\"></span><button class=\"btn\" type=\"button\" id=\"sourceHandoffRetry\" hidden>重新核对当前图</button></div>\n<div class=\"chart-meta\" id=\"chartMeta\" aria-live=\"polite\">\n  <div class=\"chart-meta-row muted\" id=\"chartMetaWindow\" hidden></div>\n  <div class=\"chart-meta-row\" id=\"chartMetaCandle\" hidden></div>\n  <div class=\"chart-meta-row\" id=\"chartMetaIndicators\" hidden></div>\n</div>\n<div class=\"comparison-legend\" id=\"comparisonLegend\" role=\"group\" aria-label=\"对比走势\" hidden></div>\n<div class=\"drawing-selection-actions\" id=\"drawingSelectionActions\" hidden role=\"group\" aria-label=\"所选图形\">\n  <span id=\"drawingSelectedName\"></span><button class=\"btn\" id=\"drawingSelectedEdit\" type=\"button\">修改</button><button class=\"btn\" id=\"drawingSelectedDelete\" type=\"button\">删除</button><span class=\"muted\" data-i18n=\"drawingDragHint\">拖动圆点调整</span>\n</div><div class=\"drawing-anchor-editor\" id=\"drawingAnchorEditor\" hidden></div><div class=\"drawing-action-status muted\" id=\"drawingActionStatus\" role=\"status\" hidden></div>\n<div class=\"chart-wrap\">\n  <div id=\"klineChart\"></div>\n  <div class=\"pane-hover-controls\" id=\"paneHoverControls\" role=\"group\" aria-label=\"副图操作\" hidden><button type=\"button\" data-pane-action=\"down\" title=\"下移副图\" aria-label=\"下移副图\">↓</button><button type=\"button\" data-pane-action=\"collapse\" title=\"收起副图\" aria-label=\"收起副图\">⌃</button><button type=\"button\" data-pane-action=\"maximize\" title=\"放大副图\" aria-label=\"放大副图\">⤢</button></div>\n  <div class=\"session-guide-layer\" id=\"sessionGuideLayer\" aria-hidden=\"true\"></div>\n  <svg class=\"ma-layer\" id=\"maLayer\" aria-hidden=\"true\"></svg>\n  <div class=\"crosshair-time-label\" id=\"crosshairTimeLabel\" hidden aria-hidden=\"true\"></div>\n  <div class=\"user-drawing-layer\" id=\"userDrawingLayer\" aria-hidden=\"true\"></div>\n  <div class=\"drawing-selection-layer\" id=\"drawingSelectionLayer\"></div>\n  <div class=\"drawing-capture-layer\" id=\"drawingCaptureLayer\" aria-hidden=\"true\"></div>\n  <div class=\"price-alert-layer\" id=\"priceAlertLayer\" aria-hidden=\"true\"></div>\n  <div class=\"percent-axis\" id=\"percentAxis\" aria-label=\"涨跌幅坐标轴\"></div>\n  <div class=\"chart-status\" id=\"chartStatus\"></div>\n  <div class=\"chart-loading-overlay\" id=\"chartLoadingOverlay\" role=\"status\" aria-live=\"polite\" hidden><div class=\"chart-loading-card\"><span class=\"chart-loading-spinner\" aria-hidden=\"true\"></span><span id=\"chartLoadingText\">正在拉取数据…</span></div></div>\n  <div id=\"rangeBanner\" role=\"status\" aria-live=\"polite\" style=\"display:none;\">\n    <span id=\"rangeText\"></span>\n    <div class=\"selection-banner-actions\">\n      <button class=\"btn primary\" id=\"rangeAnalyzeBtn\">📊 区间统计</button>\n      <button class=\"btn selection-dismiss\" id=\"rangeClearBtn\" aria-label=\"关闭\" title=\"关闭\">×</button>\n    </div>\n  </div>\n  <section class=\"range-stats-card\" id=\"rangeStatsCard\" aria-live=\"polite\" hidden></section>\n  <div class=\"chart-context-menu\" id=\"chartContextMenu\" role=\"menu\" aria-label=\"K线快捷操作\">\n    <button type=\"button\" id=\"contextAddWatchBtn\" role=\"menuitem\">加入自选</button>\n  </div>\n</div>\n<div class=\"canvas-resizer\" id=\"canvasResizer\" role=\"separator\" aria-label=\"调整画布高度\" aria-orientation=\"horizontal\" tabindex=\"0\" title=\"拖动调整高度，双击恢复自适应\"></div>\n<div class=\"cards\" id=\"cards\" style=\"display:none;\"></div>\n<div class=\"tables\" id=\"tables\" style=\"display:none;\"></div>\n<div id=\"errorBox\" class=\"err\" style=\"display:none;\"></div>\n</section>\n<section class=\"security-panel insight-panel\" id=\"marketWorkspacePanel\" role=\"tabpanel\" aria-labelledby=\"securityTabMarket\"></section>\n<section class=\"security-panel insight-panel\" id=\"dragonWorkspacePanel\" role=\"tabpanel\" aria-labelledby=\"securityTabDragon\" hidden></section>\n<section class=\"security-panel insight-panel\" id=\"sectorWorkspacePanel\" role=\"tabpanel\" aria-labelledby=\"securityTabSector\" hidden></section>\n<section class=\"security-panel insight-panel\" id=\"newsWorkspacePanel\" role=\"tabpanel\" aria-labelledby=\"securityTabNews\" hidden></section>\n<section class=\"security-panel insight-panel\" id=\"companyWorkspacePanel\" role=\"tabpanel\" aria-labelledby=\"securityTabCompany\" hidden></section>\n</div>\n</div>\n<aside class=\"watchlist-rail\" id=\"watchlistRail\" aria-label=\"自选列表\" aria-hidden=\"true\">\n  <div class=\"watchlist-rail-header\"><span id=\"watchlistRailHeading\">自选</span><button class=\"btn icon-btn\" id=\"watchlistRailCloseBtn\" type=\"button\" title=\"收起自选侧栏\" aria-label=\"收起自选侧栏\">&times;</button></div>\n  <div class=\"watchlist-groupbar\">\n    <select class=\"watchlist-group-select\" id=\"watchlistRailGroupSelect\" aria-label=\"自选分组\"></select>\n    <div class=\"watchlist-group-actions\">\n      <button class=\"btn watchlist-group-action\" id=\"watchlistRailGroupAddBtn\" type=\"button\" title=\"新建分组\" aria-label=\"新建分组\"><span aria-hidden=\"true\">+</span></button>\n      <button class=\"btn watchlist-group-action\" id=\"watchlistRailGroupRenameBtn\" type=\"button\" title=\"重命名分组\" aria-label=\"重命名分组\"><span aria-hidden=\"true\">✎</span></button>\n      <button class=\"btn watchlist-group-action\" id=\"watchlistRailGroupDeleteBtn\" type=\"button\" title=\"删除分组\" aria-label=\"删除分组\"><span aria-hidden=\"true\">&times;</span></button>\n    </div>\n  </div>\n  <div class=\"watchlist-overview\"><div class=\"watchlist-summary\" id=\"watchlistSummary\"></div><div class=\"watchlist-batchbar\"><select class=\"watchlist-sort\" id=\"watchlistSortSelect\" aria-label=\"自选排序\"></select><button class=\"btn watchlist-batch-open\" id=\"watchlistBatchOpenBtn\" type=\"button\" title=\"打开所选标的\">打开所选</button><button class=\"btn watchlist-import\" id=\"watchlistImportBtn\" type=\"button\" title=\"批量导入自选\">导入</button></div></div>\n  <div class=\"watchlist-batch-actions\" id=\"watchlistBatchBar\" hidden><span class=\"watchlist-batch-count\">已选 <b id=\"watchlistBatchCount\">0</b></span><button class=\"btn\" id=\"watchlistBatchAllBtn\" type=\"button\">全选</button><select class=\"watchlist-sort\" id=\"watchlistBatchMoveSelect\" aria-label=\"移动到分组\"></select><button class=\"btn\" id=\"watchlistBatchDeleteBtn\" type=\"button\">删除所选</button></div>\n  <div class=\"watchlist-items watchlist-rail-items\" id=\"watchlistRailItems\"></div>\n</aside>\n<div class=\"group-dialog-backdrop\" id=\"groupDialog\" hidden>\n  <form class=\"group-dialog\" id=\"groupDialogForm\" aria-labelledby=\"groupDialogTitle\">\n    <h2 class=\"group-dialog-title\" id=\"groupDialogTitle\">新建分组</h2>\n    <input class=\"group-dialog-input\" id=\"groupDialogInput\" type=\"text\" maxlength=\"24\" autocomplete=\"off\" />\n    <div class=\"group-dialog-error\" id=\"groupDialogError\" aria-live=\"polite\"></div>\n    <div class=\"group-dialog-actions\"><button class=\"btn\" id=\"groupDialogCancel\" type=\"button\">取消</button><button class=\"btn primary\" id=\"groupDialogSubmit\" type=\"submit\">创建</button></div>\n  </form>\n</div>\n<div class=\"group-dialog-backdrop\" id=\"importDialog\" hidden>\n  <form class=\"group-dialog import-dialog\" id=\"importDialogForm\" aria-labelledby=\"importDialogTitle\">\n    <h2 class=\"group-dialog-title\" id=\"importDialogTitle\">批量导入自选</h2>\n    <p class=\"import-dialog-hint\" id=\"importDialogHint\">每行一个标的，支持「代码」或「代码 名称」，也支持顿号、逗号或空格分隔。代码可省略交易所后缀。</p>\n    <textarea class=\"group-dialog-input import-dialog-input\" id=\"importDialogInput\" rows=\"8\" spellcheck=\"false\" autocomplete=\"off\" placeholder=\"605006 山东玻纤&#10;002068 黑猫股份&#10;512400\"></textarea>\n    <div class=\"group-dialog-error\" id=\"importDialogError\" aria-live=\"polite\"></div>\n    <div class=\"import-dialog-preview\" id=\"importDialogPreview\" aria-live=\"polite\" hidden></div>\n    <div class=\"group-dialog-actions\">\n      <button class=\"btn\" id=\"importDialogCancel\" type=\"button\">取消</button>\n      <button class=\"btn primary\" id=\"importDialogSubmit\" type=\"submit\">导入</button>\n    </div>\n  </form>\n</div>\n<div class=\"interface-popover\" id=\"interfacePopover\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"interfaceTitle\" hidden>\n  <strong id=\"interfaceTitle\" data-i18n=\"interfaceTitle\">图表界面</strong>\n  <p id=\"interfaceStatus\" class=\"muted\"></p>\n  <label class=\"interface-option\"><input type=\"radio\" name=\"interfaceMode\" value=\"auto\"><span><b data-i18n=\"interfaceAuto\">自动（经典侧栏）</b><small data-i18n=\"interfaceAutoHelp\">兼容旧设置；默认保留随时可用的经典 K 按钮。</small></span></label>\n  <label class=\"interface-option\"><input type=\"radio\" name=\"interfaceMode\" value=\"classic\"><span><b data-i18n=\"interfaceClassic\">经典独立侧栏</b><small data-i18n=\"interfaceClassicHelp\">保留右侧 K 按钮和宽度拖动体验。</small></span></label>\n  <label class=\"interface-option\"><input type=\"radio\" name=\"interfaceMode\" value=\"better-sidebar\"><span><b data-i18n=\"interfaceTab\">工作台标签</b><small data-i18n=\"interfaceTabHelp\">在新版工作台中以原生 Tab 打开 K 线助手。</small></span></label>\n  <p id=\"interfaceFallback\" class=\"muted\" hidden data-i18n=\"interfaceFallback\">当前宿主没有可用的标签接口，暂时使用经典侧栏。</p>\n  <label class=\"interface-option\"><input id=\"interfaceAutoOpen\" type=\"checkbox\"><span data-i18n=\"interfaceAutoOpen\">分析完成后自动打开 K 线 Tab（保持面板的展开状态）</span></label>\n  <p id=\"interfaceSaveStatus\" role=\"status\"></p>\n  <div class=\"welcome-actions\"><button class=\"btn\" id=\"interfaceCancel\" type=\"button\" data-i18n=\"cancel\">取消</button><button class=\"btn primary\" id=\"interfaceSave\" type=\"button\" data-i18n=\"interfaceSave\">保存并刷新</button></div>\n</div>\n<div class=\"welcome-backdrop\" id=\"uiUpgradeDialog\" hidden>\n  <section class=\"welcome-dialog\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"uiUpgradeTitle\">\n    <button class=\"welcome-close\" id=\"uiUpgradeClose\" type=\"button\" aria-label=\"关闭 / Close\">&times;</button>\n    <h2 id=\"uiUpgradeTitle\" data-i18n=\"interfaceUpgrade\">K 线界面升级</h2>\n    <p data-i18n=\"interfaceUpgradeHelp\">现在可以继续使用经典独立侧栏，也可以在 Better Sidebar 中使用“非凸K线助手 / dsh_kline”Tab。</p>\n    <p id=\"uiUpgradeCurrent\"></p>\n    <p data-i18n=\"interfaceWelcomeHint\">随时通过右上角“UI”按钮切换显示方式。</p>\n    <div class=\"welcome-actions\"><button class=\"btn\" id=\"uiUpgradeKeep\" type=\"button\" data-i18n=\"interfaceKeep\">保持当前界面</button><button class=\"btn primary\" id=\"uiUpgradeChoose\" type=\"button\" data-i18n=\"interfaceChoose\">查看并选择界面</button></div>\n  </section>\n</div>\n<div class=\"welcome-backdrop\" id=\"welcomeDialog\" hidden>\n  <section class=\"welcome-dialog\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"welcomeTitle\">\n    <button class=\"welcome-close\" id=\"welcomeCloseBtn\" type=\"button\" aria-label=\"关闭\">&times;</button>\n    <h2 class=\"welcome-title\" id=\"welcomeTitle\" data-i18n=\"welcomeTitle\">欢迎使用非凸 K 线助手</h2>\n    <p class=\"welcome-lead\" data-i18n=\"welcomeLead\">用自然语言查看行情、K 线、指标和标的信息。</p>\n    <p id=\"interfaceWelcomeCurrent\" hidden></p>\n    <ul class=\"welcome-list\">\n      <li data-i18n=\"welcomeItemChart\">先选择标的，再按需加载数据和分析图表。</li>\n      <li data-i18n=\"welcomeItemLevels\">需要时点击“关键点位”，查看支撑位和压力位分析。</li>\n      <li data-i18n=\"welcomeItemSource\">支持 FTShare，也支持其他数据源提供标准化 OHLCV 数据。</li>\n      <li data-i18n=\"welcomeItemWatchlist\">自选和分组保存在当前浏览器中。</li>\n    </ul>\n    <div class=\"welcome-ftshare\">\n      <div class=\"welcome-ftshare-title\" data-i18n=\"welcomeFtshareTitle\">想使用更多数据？</div>\n      <div data-i18n=\"welcomeFtshareDetail\">沪深 A 股历史日 K 可使用免 Key 备用源；分钟 K 和更多数据按 FTShare 套餐提供。</div>\n    </div>\n    <div class=\"settings-link-row\"><a id=\"welcomeFtshareAccountLink\" data-ftshare-entry=\"welcome\" data-ftshare-destination=\"account\" href=\"https://ftai.chat/login?utm_source=dsh_kline&amp;utm_medium=AI&amp;utm_campaign=dsh&amp;utm_content=welcome&amp;redirect_uri=https%253A%252F%252Fftai.chat%252Fme%252Fprofile%253Futm_source%253Ddsh_kline%2526utm_medium%253DAI%2526utm_campaign%253Ddsh%2526utm_content%253Dwelcome\" target=\"_blank\" rel=\"noopener noreferrer\" data-i18n=\"ftshareAccount\">注册 / 登录</a><a id=\"welcomeFtshareWebsiteLink\" data-ftshare-entry=\"welcome\" data-ftshare-destination=\"website\" href=\"https://ftai.chat/ftshare?utm_source=dsh_kline&amp;utm_medium=AI&amp;utm_campaign=dsh&amp;utm_content=welcome\" target=\"_blank\" rel=\"noopener noreferrer\" data-i18n=\"ftshareWebsite\">FtShare 官网</a></div>\n    <div class=\"welcome-actions\"><button class=\"btn\" id=\"welcomeLaterBtn\" type=\"button\" data-i18n=\"welcomeLater\">稍后设置</button><button class=\"btn primary\" id=\"welcomeConfigureBtn\" type=\"button\" data-i18n=\"welcomeConfigure\">连接 FtShare</button></div>\n  </section>\n</div>\n<div class=\"market-ticker\" id=\"marketTicker\" aria-live=\"polite\"><div class=\"market-ticker-flow\"><div class=\"market-ticker-track\" id=\"marketTickerTrack\"></div></div><div class=\"market-ticker-meta\" id=\"marketTickerMeta\"></div></div>\n<div class=\"activity-notice\" id=\"activityNotice\" role=\"status\" aria-live=\"polite\" hidden><span class=\"activity-notice-spinner\" aria-hidden=\"true\"></span><span id=\"activityNoticeText\"></span></div>\n<div id=\"viewScrollbar\" role=\"scrollbar\" aria-controls=\"viewScroll\" aria-orientation=\"vertical\" aria-valuemin=\"0\" aria-valuemax=\"100\" aria-valuenow=\"0\" tabindex=\"0\">\n  <div id=\"viewScrollbarThumb\"></div>\n</div>\n</div>\n\n\n";
		function mountKlineView(root, payload, dependencies = {}) {
			if (payload?.view_source_guard) throw new Error("当前图来源凭证不能作为普通图表入口渲染。");
			if (payload?.drawing_guard) throw new Error("绘图准备结果尚未应用，不能通过普通图表入口绕过状态检查。");
			const host = root.host;
			const storagePrefix = "dsh-kline:conversation:" + encodeURIComponent(dependencies.conversationId || "");
			const viewKey = storagePrefix + ":view";
			let restored = false;
			try {
				const saved = JSON.parse(globalThis.localStorage.getItem(viewKey) || "null");
				const drawingUpdate = mergeHorizontalLineSnapshot(payload, saved);
				if (drawingUpdate) {
					payload = drawingUpdate;
					restored = true;
				}
				const confirmedRestore = payload?._live_chart_session === dependencies.chartSession && payload?._live_application_pending === false && saved?.payload?._live_chart_session === dependencies.chartSession && saved?.payload?._live_application_pending === false;
				if (!drawingUpdate && payload?.workspace_mode !== "launcher" && (saved?.session === dependencies.chartSession || confirmedRestore) && Array.isArray(saved.payload?.chartCommands)) {
					payload = saved.payload;
					restored = true;
				}
			} catch {}
			if (payload?.drawing_guard || payload?.view_source_guard || payload?._live_application_pending) throw new Error("缓存中的绘图候选尚未确认，不能直接渲染。");
			const controller = new AbortController();
			dependencies.restored = restored;
			dependencies.saveView = (next) => {
				if (controller.signal.aborted || next?._live_application_pending) return;
				dependencies.onIdentity?.(next.symbol, next.name);
				try {
					globalThis.localStorage.setItem(viewKey, JSON.stringify({
						session: dependencies.chartSession,
						payload: next
					}));
				} catch {}
			};
			dependencies.storage = {
				getItem: (key) => globalThis.localStorage.getItem(key === "dsh-kline.workspace.v1" ? storagePrefix + ":workspace" : key),
				setItem: (key, value) => {
					if (!controller.signal.aborted) globalThis.localStorage.setItem(key === "dsh-kline.workspace.v1" ? storagePrefix + ":workspace" : key, value);
				},
				removeItem: (key) => globalThis.localStorage.removeItem(key === "dsh-kline.workspace.v1" ? storagePrefix + ":workspace" : key)
			};
			root.innerHTML = `<style>${VIEW_STYLE}</style><div class="dsh-kline-view-body">${VIEW_MARKUP}</div>`;
			const body = root.querySelector(".dsh-kline-view-body");
			const lifecycle = createScopedWindow(host, payload, dependencies);
			const window = lifecycle.window;
			window.__DSH_KLINE_INITIAL_CHART_SESSION__ = dependencies.chartSession;
			const document = createScopedDocument(root, host, body);
			const fetch = (input, init) => {
				if (typeof input === "string" && input.startsWith("/api/tools/")) return globalThis.fetch("/dsh-kline/api/tools/" + input.slice(11), {
					...init,
					signal: controller.signal
				});
				return globalThis.fetch(input, init);
			};
			const contextPublisher = createChartContextPublisher({
				conversationId: dependencies.ownerConversationId ?? dependencies.conversationId,
				capture: () => captureChartContext(lastChartPayload?._live_chart_session || dependencies.chartSession),
				isActive: () => !controller.signal.aborted && host.isConnected && globalThis.document.visibilityState !== "hidden" && (dependencies.isVisible?.() ?? true),
				apply: (next, token) => applyLiveDrawingCommands(next, token),
				confirm: (token) => confirmLiveDrawingApplication(token),
				captureSource: () => captureLiveChartSource(),
				bindSource: (token, previous) => bindLiveChartSource(token, previous),
				confirmSource: (token, confirmed) => confirmLiveChartSource(token, confirmed),
				onSourceStatus: (status) => renderLiveSourceStatus(status),
				onPublished: (publication) => {
					window.__DSH_KLINE_OBSERVATION__ = publication;
					renderDrawingWorkbench?.();
					renderDrawingInteraction?.();
				},
				feedback: () => collectDrawingFeedback(lastChartPayload, captureChartContext(lastChartPayload?._live_chart_session || dependencies.chartSession), kchart)
			});
			window.__DSH_KLINE_DRAWING_FEEDBACK__ = (next, previous, phase) => collectDrawingFeedback(next, captureChartContext(lastChartPayload?._live_chart_session || dependencies.chartSession), kchart, previous, phase);
			window.__DSH_KLINE_REPORT_CONTEXT__ = contextPublisher.notify;
			window.__DSH_KLINE_SYNC_CONTEXT__ = contextPublisher.sync;
			window.__DSH_KLINE_SOURCE_KEY__ = drawingSourceKey;
			window.__DSH_KLINE_RETRY_SOURCE__ = contextPublisher.retrySource;
			dependencies.onContextPublisher?.(contextPublisher);
			let currentAdjust = window.__DSH_CHART_SESSION__?.adjust || "none";
			const embedded = Boolean(window.__DSH_KLINE_EMBEDDED__);
			function sanitizeToolArguments(args = {}) {
				if (!args || typeof args !== "object") return {};
				return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== void 0));
			}
			async function callTool(name, args, { timeoutMs = 0 } = {}) {
				const toolArgs = sanitizeToolArguments(args);
				const controller = timeoutMs > 0 ? new AbortController() : null;
				let timer = null;
				try {
					const request = (async () => {
						const response = await fetch(`/dsh-kline/api/tools/${encodeURIComponent(name)}`, {
							method: "POST",
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(toolArgs),
							...controller ? { signal: controller.signal } : {}
						});
						const result = await response.json();
						if (!response.ok) throw Object.assign(new Error(result?.message || result?.error || `HTTP ${response.status}`), {
							code: result?.error_code || result?.reason || result?.error || "",
							status: response.status
						});
						return result;
					})();
					if (!controller) return await request;
					return await Promise.race([request, new Promise((_, reject) => {
						timer = window.setTimeout(() => {
							reject(Object.assign(/* @__PURE__ */ new Error(`${name} timed out`), { code: "backend_timeout" }));
							controller.abort();
						}, timeoutMs);
					})]);
				} finally {
					if (timer !== null) window.clearTimeout(timer);
				}
			}
			function sleep(ms) {
				return new Promise((resolve) => window.setTimeout(resolve, ms));
			}
			function isRetryableToolError(error) {
				const message = String(error?.message || error || "").toLowerCase();
				return /(timeout|timed out|network|temporar|429|503|fetch_failed|stock_candlesticks)/.test(message);
			}
			async function callMarketTool(name, args, attempts = 2, options = {}) {
				let lastError = null;
				for (let attempt = 0; attempt < attempts; attempt += 1) try {
					const result = await callTool(name, args, options);
					const structured = result?.structuredContent || result || {};
					if (result?.isError || structured.ok === false) throw Object.assign(new Error(structured.message || structured.error || `${name} failed`), {
						code: structured.error_code || structured.reason || structured.error || "",
						ftshare_key_configured: structured.ftshare_key_configured
					});
					return result;
				} catch (error) {
					lastError = error;
					if (attempt + 1 >= attempts || !isRetryableToolError(error)) break;
					await sleep(420 * (attempt + 1));
				}
				throw lastError || /* @__PURE__ */ new Error(`${name} failed`);
			}
			let kchart = null;
			let currentSymbol = "";
			let currentName = "";
			let currentInterval = "day";
			let currentRangeKey = "ytd";
			let customRangeStart = "";
			let customRangeEnd = "";
			let currentCandles = [];
			let sourceCandles = [];
			let sourceCandleInterval = "day";
			let sourceCandleIntervalValue = null;
			let lastChartPayload = null;
			let localChartDataMeta = null;
			let exchangeTimezone = "Asia/Shanghai";
			let activeMaMaps = [];
			let activeVwapMap = null;
			let activeIndicatorMaps = /* @__PURE__ */ new Map();
			const taIndicatorCache = /* @__PURE__ */ new Map();
			let localIndicatorRequestId = 0;
			let lastMarks = [];
			let lastLines = [];
			let lastHorizontalLines = [];
			let lastAgentTrendLines = [];
			let lastAgentChannels = [];
			let lastAgentRectangles = [];
			let lastAgentFibonacci = [];
			let lastAgentPolylines = [];
			let lastAgentAnnotations = [];
			let lastAgentSeriesLines = [];
			let lastAgentPriceBands = [];
			let lastAgentPriceSticks = [];
			let lastAgentPricePatterns = [];
			let lastAgentNineCounts = [];
			const patternGroupRegistry = /* @__PURE__ */ new Map();
			const legacySequenceRowHashes = /* @__PURE__ */ new Map();
			let maVisible = true;
			let emaVisible = false;
			let vwapVisible = false;
			let volVisible = true;
			let macdVisible = false;
			let kdjVisible = false;
			let bollVisible = false;
			let rsiVisible = false;
			let atrVisible = false;
			function resetIndicatorVisibility() {
				maVisible = true;
				emaVisible = false;
				vwapVisible = false;
				volVisible = true;
				macdVisible = true;
				kdjVisible = false;
				bollVisible = false;
				rsiVisible = false;
				atrVisible = false;
			}
			let overlaysRegistered = false;
			const registeredMaIndicators = /* @__PURE__ */ new Set();
			const registeredMaGroupIndicators = /* @__PURE__ */ new Set();
			const registeredAgentSeriesIndicators = /* @__PURE__ */ new Set();
			const activeAgentSeriesIndicators = /* @__PURE__ */ new Set();
			const agentSeriesRegistry = /* @__PURE__ */ new Map();
			const registeredAgentBandIndicators = /* @__PURE__ */ new Set();
			const activeAgentBandIndicators = /* @__PURE__ */ new Set();
			const agentBandRegistry = /* @__PURE__ */ new Map();
			const registeredAgentStickIndicators = /* @__PURE__ */ new Set();
			const activeAgentStickIndicators = /* @__PURE__ */ new Set();
			const agentStickRegistry = /* @__PURE__ */ new Map();
			let activeMaGroupName = null;
			let redrawing = false;
			let indicatorStateVersion = 0;
			let indicatorRedrawPending = false;
			let currentSelection = null;
			let selectionOverlayId = null;
			let volumeUnit = "wan";
			let canvasBaseHeightOverride = null;
			let hostThemeOverride = ["light", "dark"].includes(window.__DSH_KLINE_THEME__) ? window.__DSH_KLINE_THEME__ : null;
			let userThemeOverride = null;
			let colorMode = "a-share";
			let languagePreference = "host";
			let viewLanguage = /^zh(?:-|$)/i.test(globalThis.navigator?.language || "") ? "zh" : "en";
			let hostPreferenceObserver = null;
			let hostThemeMediaQuery = null;
			let activeSecurityTab = "market";
			let activeCompanyTab = "overview";
			let securityWorkspaceData = null;
			let securityWorkspaceLoading = false;
			let securityWorkspaceRequestId = 0;
			const securityWorkspaceRequestTokens = /* @__PURE__ */ new Map();
			let securityIntelligenceData = null;
			let securityIntelligenceLoading = false;
			let marketPulseData = null;
			let marketPulseLoading = false;
			let marketPulseRequestId = 0;
			let marketPulsePendingSections = /* @__PURE__ */ new Set();
			let marketPulseStartTimer = null;
			let marketDirectionMode = "industry";
			let marketBoardDetail = null;
			let marketBoardDetailLoading = false;
			let marketBoardDetailRequestId = 0;
			let securityIntelligenceRequestId = 0;
			const workspaceTabs = [];
			let activeWorkspaceTabId = "";
			let openingSymbol = false;
			let symbolOpenRequestId = 0;
			let symbolSearchResults = [];
			let symbolSearchActiveIndex = -1;
			let symbolSearchDebounceTimer = null;
			let symbolSearchRequestId = 0;
			let symbolSearchComposing = false;
			let symbolSearchCompositionEndedAt = 0;
			let compareSearchResults = [];
			let compareSearchActiveIndex = -1;
			let compareSearchRequestId = 0;
			let compareSearchDebounceTimer = null;
			let compareSearchComposing = false;
			const SYMBOL_SEARCH_CACHE_TTL_MS = 300 * 1e3;
			const SYMBOL_SEARCH_CACHE_MAX_ENTRIES = 48;
			const symbolSearchCache = /* @__PURE__ */ new Map();
			const PREFETCH_DAILY_LIMIT = 2080;
			const PREFETCH_CANDLE_TTL_MS = 90 * 1e3;
			const PREFETCH_WORKSPACE_TTL_MS = 300 * 1e3;
			const prefetchedCandles = /* @__PURE__ */ new Map();
			const candlePrefetchTasks = /* @__PURE__ */ new Map();
			const prefetchedWorkspaces = /* @__PURE__ */ new Map();
			const workspacePrefetchTasks = /* @__PURE__ */ new Map();
			const SYMBOL_DIRECTORY_STORAGE_KEY = "dsh-kline.symbol-directory.v3";
			const LEGACY_SYMBOL_DIRECTORY_STORAGE_KEY = "dsh-kline.symbol-directory.v2";
			let symbolDirectory = [];
			let symbolDirectoryExpiresAt = 0;
			let symbolDirectoryRefreshInFlight = false;
			let symbolDirectoryMeta = {
				source: "",
				provider_id: "",
				source_version: "",
				coverage: {},
				stale: false,
				needs_external_refresh: false
			};
			const WORKSPACE_STORAGE_KEY = "dsh-kline.workspace.v1";
			const WATCHLIST_STORAGE_KEY = "dsh-kline.watchlist.v2";
			const LEGACY_WATCHLIST_STORAGE_KEY = "dsh-kline.watchlist.v1";
			const WATCHLIST_MAX_ITEMS = 200;
			const WATCHLIST_MAX_GROUPS = 12;
			let watchlist = [];
			let watchlistGroups = [];
			let activeWatchlistGroupId = "default";
			let watchlistRevision = 0;
			let watchlistUpdatedAt = 0;
			let watchlistDirty = false;
			let watchlistSaveInFlight = null;
			let watchlistSaveQueued = false;
			let watchlistRailOpen = false;
			let priceAlerts = [];
			let priceAlertOverlayIds = [];
			let crosshairCandle = null;
			let chartLongPressTimer = null;
			let chartLongPressOrigin = null;
			let marketTickerItems = [];
			let marketTickerUpdatedAt = 0;
			let marketTickerStatus = "unavailable";
			let marketTickerStale = false;
			let marketTickerRefreshTimer = null;
			let marketTickerRefreshInFlight = false;
			let marketTickerInitialized = false;
			let marketTickerMissing = [];
			let marketTickerSource = "";
			const MARKET_TICKER_REFRESH_MS = 6e4;
			const MARKET_INDEX_SLOTS = [
				{
					market: "CN",
					name: "上证指数",
					symbol: "000001.XSHG"
				},
				{
					market: "CN",
					name: "沪深300",
					symbol: "000300.XSHG"
				},
				{
					market: "CN",
					name: "深证成指",
					symbol: "399001.XSHE"
				},
				{
					market: "CN",
					name: "创业板指",
					symbol: "399006.XSHE"
				},
				{
					market: "HK",
					name: "恒生指数",
					symbol: "100.HSI"
				},
				{
					market: "US",
					name: "纳斯达克100",
					symbol: "100.NDX"
				},
				{
					market: "US",
					name: "标普500",
					symbol: "100.SPX"
				},
				{
					market: "US",
					name: "道琼斯",
					symbol: "100.DJIA"
				}
			];
			const MARKET_TICKER_BATCHES = [
				["000001.XSHG"],
				[
					"000300.XSHG",
					"399001.XSHE",
					"399006.XSHE"
				],
				["100.HSI"],
				[
					"100.NDX",
					"100.SPX",
					"100.DJIA"
				]
			];
			let marketTickerPendingSymbols = new Set(MARKET_INDEX_SLOTS.map((item) => item.symbol));
			const WORKSPACE_RATE_LIMIT_RETRY_MS = 9e3;
			const WORKSPACE_RATE_LIMIT_MAX_RETRIES = 1;
			const workspaceRetryTimers = /* @__PURE__ */ new Map();
			const workspaceRetryAttempts = /* @__PURE__ */ new Map();
			const MARKET_FOREGROUND_GRACE_MS = 1100;
			const MARKET_BACKGROUND_DELAY_MS = 3e3;
			let chartDataSource = "mcp";
			let chartDataSourceUrl = "";
			let chartDataUpdatedAt = 0;
			let chartDataStatus = "unavailable";
			let chartDataStale = false;
			let chartDataRangeFallback = "";
			let chartDataRefreshInFlight = false;
			let chartDataRetryTimer = null;
			let lastDataFetchRequest = null;
			const CHART_DATA_RETRY_MS = 15e3;
			const MAX_PRICE_ALERTS = 32;
			const WATCHLIST_QUOTE_LIMIT = 200;
			const WATCHLIST_QUOTE_CONCURRENCY = 6;
			const WATCHLIST_QUOTE_REFRESH_MS = 6e4;
			let watchlistQuotes = /* @__PURE__ */ new Map();
			let watchlistQuoteRefreshTimer = null;
			let watchlistQuoteRefreshInFlight = false;
			let watchlistSort = "manual";
			let selectedWatchSymbols = /* @__PURE__ */ new Set();
			let comparisonSeries = [];
			let comparisonRestores = [];
			let indicatorsBeforeIntraday = null;
			const MAX_COMPARISONS = 12;
			const COMPARISON_COLORS = [
				"#7c3aed",
				"#d97706",
				"#0284c7",
				"#db2777",
				"#0d9488",
				"#6366f1",
				"#b45309",
				"#059669",
				"#c026d3",
				"#e11d48",
				"#2563eb",
				"#65a30d"
			];
			function nextComparisonColor() {
				return COMPARISON_COLORS.find((color) => !comparisonSeries.some((item) => item.color === color)) || COMPARISON_COLORS[comparisonSeries.length % COMPARISON_COLORS.length];
			}
			const registeredComparisonIndicators = /* @__PURE__ */ new Set();
			const activeComparisonIndicators = /* @__PURE__ */ new Set();
			let comparisonRenderState = null;
			let comparisonLegendStructureKey = "";
			let userDrawings = [];
			let drawingMode = "";
			let drawingDraft = null;
			const MAX_USER_DRAWINGS = 48;
			const RANGE_PRESETS = {
				"1d": {
					days: 2,
					limit: 250,
					labelKey: "range1d"
				},
				"5d": {
					days: 8,
					limit: 14,
					labelKey: "range5d"
				},
				"10d": {
					days: 16,
					limit: 24,
					labelKey: "range10d"
				},
				"30d": {
					days: 46,
					limit: 60,
					labelKey: "range30d"
				},
				ytd: {
					days: null,
					limit: null,
					labelKey: "rangeYtd"
				},
				"1y": {
					days: 370,
					limit: 390,
					labelKey: "range1y"
				},
				"5y": {
					days: 1830,
					limit: 1900,
					labelKey: "range5y"
				},
				custom: {
					days: null,
					limit: 4e3,
					label: "Custom"
				}
			};
			const UI_COPY = {
				zh: {
					interfaceLabel: "UI",
					interfaceTab: "工作台标签",
					interfaceTitle: "图表界面",
					interfaceAuto: "自动（经典侧栏）",
					interfaceClassic: "经典独立侧栏（推荐）",
					interfaceAutoHelp: "兼容旧设置；默认保留随时可用的经典 K 按钮。",
					interfaceClassicHelp: "新对话即可使用 K 按钮，保留右侧展开和宽度拖动体验。",
					interfaceTabHelp: "在新版工作台中以原生 Tab 打开 K 线助手。",
					interfaceFallback: "当前宿主没有可用的标签接口，暂时使用经典侧栏。",
					interfaceAutoOpen: "分析完成后自动打开 K 线界面",
					interfaceSave: "保存并刷新",
					interfaceSaveFailed: "无法保存偏好，请允许浏览器本地存储后重试。",
					interfaceUpgrade: "K 线界面",
					interfaceUpgradeHelp: "默认使用经典独立侧栏，也可选择工作台标签。",
					interfaceWelcomeHint: "随时通过右上角“UI”按钮切换显示方式。",
					interfaceKeep: "保持当前界面",
					interfaceChoose: "查看并选择界面",
					interfaceCurrent: "当前：{preference} · 正在使用 {mode}",
					toolbarHint: "单击 K 线 · 再点终点选择区间 · 可查看区间统计",
					capDaily: "日 K",
					capIndicators: "技术指标",
					capMinute: "分钟 K",
					capNews: "新闻",
					capMarket: "大盘",
					capCompany: "公司资料",
					capAvailable: "当前可用",
					capSourceDependent: "取决于数据源",
					capLocked: "当前套餐未提供",
					capNotTested: "尚未测试",
					range1d: "1D",
					range5d: "5D",
					range10d: "10日",
					range30d: "30日",
					rangeYtd: "今年",
					range1y: "1年",
					range5y: "5年",
					keyLevels: "关键点位",
					keyLevelsLoading: "正在分析关键点位…",
					keyLevelsNeedData: "请先加载有效的 K 线数据，再分析关键点位。",
					keyLevelsFailed: "温馨提示：当前数据暂时无法完成关键点位分析，请稍后重试。",
					keyLevelPlanTitle: "参考价位",
					keyLevelPlanNote: "仅供参考",
					keyPlanSupport: "支撑位",
					keyPlanResistance: "压力",
					keyPlanBreakout: "突破",
					keyPlanStop: "风险",
					keyPlanTarget: "下一压力",
					keyPlanSupportDetail: "回落时关注",
					keyPlanResistanceDetail: "上方阻力",
					keyPlanBreakoutDetail: "站稳后再确认",
					keyPlanStopDetail: "跌破后重新评估",
					keyPlanTargetDetail: "下一阻力",
					keyPlanSave: "画线",
					keyPlanDrawn: "已画",
					keyPlanSaved: "已添加价位线",
					helpExamplesTitle: "可以这样提问",
					helpExampleOne: "查看紫金矿业的 K 线",
					helpExampleTwo: "分析最近一个月的支撑位和压力位",
					helpExampleThree: "比较紫金矿业和沪深 300",
					helpExampleFour: "查看这只股票最近的新闻和公司资料",
					welcomeItemLevels: "需要时点击“关键点位”，查看支撑位和压力位分析。",
					clear: "清标注",
					search: "搜索",
					searchSubmit: "提交搜索",
					searchPlaceholder: "搜索代码或名称",
					searchLabel: "搜索股票",
					versionUpdates: "版本与更新",
					currentSource: "当前数据源",
					sourceCapabilities: "可用能力",
					sourceCapabilityDaily: "日 K 与常用技术指标",
					sourceCapabilityOptional: "分钟 K / 新闻 / 大盘 / 简况：按数据源与套餐提供",
					externalSourceTitle: "其他数据源",
					externalSourceDetail: "接入其他行情数据后，也可以继续使用 K 线和指标。",
					externalSourceHint: "请先在 dsh 中完成接入；当前设置页暂不支持直接切换。",
					sourceFreeMode: "FTShare 按套餐提供不同数据权限：免费版可用基础股票 K 线；分钟 K、新闻等能力以具体接口和套餐为准。保存 Key 后可查看当前能力状态。",
					themeCurrent: "当前主题",
					languageCurrent: "当前语言",
					followHost: "跟随宿主（默认）",
					themeLight: "浅色",
					themeDark: "深色",
					overviewRoleTitle: "插件如何工作",
					overviewIntro: "非凸 K 线助手是 dsh 的行情分析插件。dsh 负责理解你的需求，插件负责取数、计算和展示；分析结果会回到对话中。",
					overviewStepOne: "在 dsh 对话中提出需求，例如“查看某标的 K 线并分析关键点位”。",
					overviewStepTwo: "插件加载数据，完成 K 线、技术指标和支撑位/压力位分析。",
					overviewStepThree: "图表在右侧展示，分析结论在对话中返回；你可以继续切换周期和指标。",
					overviewCapabilitiesTitle: "可以做什么",
					overviewCapabilityOne: "查看行情与日线、周线、月线等不同周期的 K 线。",
					overviewCapabilityTwo: "使用 MA、MACD、KDJ、BOLL、RSI、ATR、VWAP 和成交量等指标。",
					overviewCapabilityThree: "识别并标注支撑位、压力位等关键点位，辅助观察趋势和价格区间。",
					overviewCapabilityFour: "进行区间统计、标的对比、自选、预警和画线。",
					overviewCapabilityFive: "默认使用 FTShare，也支持其他数据源提供行情数据。",
					overviewStartTitle: "开始使用",
					overviewStart: "在 dsh 对话中直接提出需求，或在顶部搜索栏检索标的；选中后即可查看图表。",
					feedbackDescription: "遇到问题或有改进建议？欢迎提交反馈。",
					feedbackOpen: "提交反馈 / Send feedback",
					feedbackPrivacy: "反馈会打开 GitHub，提交内容由你主动填写。",
					helpWorkflow: "使用流程",
					helpStepOne: "在顶部搜索栏输入代码或名称，按回车检索标的。",
					helpStepTwo: "点击标的后加载行情和分析数据。",
					helpStepThree: "1D/5D 需要分钟 K；不支持时可切换到 30日，或按套餐配置 FTShare。",
					helpStepFour: "自选和分组会保存在当前用户的 dsh_kline 中；换设备仍可通过导出与导入迁移。",
					updateDescription: "查看当前版本、更新记录和发布说明。",
					indicators: "指标",
					indicatorHeading: "显示指标",
					drawingWorkbench: "绘图",
					canvasZoom: "画布缩放",
					moreTools: "更多工具",
					apply: "应用",
					maNote: "均线",
					vwapNote: "成交量加权",
					volNote: "万股",
					macdNote: "动能",
					kdjNote: "随机指标",
					bollNote: "布林带",
					rsiNote: "强弱",
					atrNote: "波动率",
					maPeriods: "MA 周期（逗号分隔）",
					volumeMa: "VOL 均线周期",
					bollPeriod: "BOLL 周期",
					bollStd: "BOLL 标准差",
					rsiPeriod: "RSI 周期",
					atrPeriod: "ATR 周期",
					volume: "量",
					volumeUnit: "成交量单位",
					switchVolume: "切换成交量单位",
					noResults: "未找到标的",
					searching: "搜索中…",
					loading: "加载 K 线…",
					fetchingData: "正在拉取数据…",
					renderingChart: "正在更新图表…",
					dataReady: "数据拉取完成",
					dataFailed: "数据拉取失败",
					retry: "重试",
					sessionOpen: "开盘",
					sessionClose: "收盘",
					intradayRangeFallback: "{range} 历史分钟数据暂未返回，已切换为 1D",
					switchToLight: "切换至日间模式",
					switchToDark: "切换至夜间模式",
					percentAxis: "涨跌幅",
					resizeCanvas: "调整画布高度",
					closeTab: "关闭标签页",
					chartTabs: "图表标签页",
					level: "价位",
					securityTabs: "标的内容",
					chart: "图表",
					news: "新闻",
					company: "简况",
					overview: "概览",
					financials: "财务",
					holders: "股东",
					latestFinancials: "核心财务",
					majorHolders: "主要股东",
					noWorkspaceData: "该页等待数据源提供标准化信息",
					workspaceLoading: "正在从当前数据源加载新闻与简况…",
					workspaceReady: "新闻与简况已更新",
					workspaceUnavailable: "温馨提示：当前数据源暂未提供新闻与简况数据",
					workspaceDataHint: "温馨提示：当前数据源暂未提供这部分信息",
					externalDataHint: "支持接入其他数据源，具体能力取决于数据源提供的内容",
					marketTickerUnavailable: "大盘行情将在数据源接入后展示",
					sourceEastmoneyFree: "东方财富免费行情",
					sourceTencentFree: "腾讯免费行情",
					openIndexChart: "查看 {name} K 线图",
					friendlyNotice: "温馨提示",
					ftshareMinuteKeyRequired: "FTShare 免费数据暂不支持分钟 K，请配置 FTSHARE_API_KEY 后重试。",
					help: "使用帮助",
					helpTitle: "使用帮助",
					helpVersion: "当前版本",
					helpRelease: "查看版本与更新",
					localPreview: "本地预览",
					newsUnavailable: "温馨提示：当前数据源暂未提供新闻数据",
					newsUnavailableHint: "接入支持新闻的数据源后，即可在这里查看资讯。",
					newsEmpty: "当前标的暂无新闻数据",
					newsEmptyHint: "可以稍后重试，或切换到支持新闻的数据源。",
					companyUnavailable: "温馨提示：当前数据源暂未提供简况数据",
					companyUnavailableHint: "接入支持公司资料的数据源后，即可在这里查看。",
					companyEmpty: "当前标的暂无简况数据",
					companyEmptyHint: "可以稍后重试，或切换到支持公司资料的数据源。",
					settingsTitle: "设置",
					closeSettings: "关闭设置",
					language: "语言",
					theme: "主题",
					dataSource: "数据源",
					settingsSourceHint: "能力取决于当前数据源。",
					sourceConnected: "已连接",
					sourceUnavailable: "等待数据源",
					localDataTitle: "本机数据",
					localDataDescription: "自选和分组会保存在当前用户的 dsh_kline 中；画线和价格标记保存在当前浏览器。你可以导出备份，或在另一台设备导入。",
					exportLocalData: "导出本机数据",
					importLocalData: "导入本机数据",
					localDataExported: "本机数据已导出",
					localDataImported: "本机数据已导入",
					localDataInvalid: "文件格式不正确，未导入任何数据。",
					ftshareConfigTitle: "FTShare 连接",
					ftshareManage: "管理 FTShare 配置",
					testCurrentConnection: "测试当前连接",
					configureAndTest: "配置并测试",
					clearConfig: "清除",
					ftshareApiKeyPlaceholder: "粘贴 FTSHARE_API_KEY（可选）",
					ftshareApiKeyLabel: "FTShare API Key",
					ftsharePersist: "保存到本机（推荐）",
					ftshareConfigNote: "仅复用当前 DSH 服务可读取的配置；不会扫描其他应用、.env、shell 配置或钥匙串。",
					ftshareConfigured: "FTShare API Key 已配置并连接成功",
					ftshareConfiguredSaved: "已配置并保存，下次启动自动使用",
					ftshareCleared: "已清除插件保存的 FTShare 配置",
					ftshareStatusConfigured: "已安装 · API Key 已配置",
					ftshareStatusConfiguredSaved: "已安装 · 已保存，下次启动自动使用",
					ftshareStatusEnvironment: "已自动连接 · 使用宿主环境配置",
					ftshareStatusExternalFile: "已自动连接 · 使用指定凭据文件",
					ftshareStatusSettingsBridge: "已自动连接 · 使用 DSH FTShare 设置",
					ftshareStatusSession: "已连接 · 仅当前进程",
					ftshareStatusAnonymous: "已安装 · 使用免费数据",
					ftshareStatusMissing: "未安装 FTShare SDK",
					ftshareHintEnvironment: "当前 DSH 服务已读取 FTSHARE_API_KEY。Key 不会显示、保存或被插件清除。",
					ftshareHintExternalFile: "当前 DSH 服务从指定凭据文件读取 Key；请在宿主侧管理它。",
					ftshareHintSettingsBridge: "当前 Key 来自 DSH 的 FTShare 设置页；插件不会显示或清除它，请在设置中管理。",
					ftshareHintPluginStore: "此 Key 由插件安全保存到本机；可在这里清除。",
					ftshareHintSession: "此 Key 只在当前 DSH 进程有效，重启后失效。",
					ftshareHintAnonymous: "未检测到可由当前 DSH 服务读取的 FTShare Key；基础免费能力仍可使用。",
					ftshareConfigTesting: "正在测试 FTShare 连接…",
					ftshareConfigFailed: "FTShare 连接失败，请检查 API Key 或稍后重试。",
					ftshareConfigInvalid: "请输入 API Key，或点击清除恢复免费模式。",
					ftshareConfigProcessOnly: "配置仅对当前 dsh 进程生效",
					ftshareAccount: "注册 / 登录",
					ftshareConnectSteps: "登录后在账号中心获取 API Key，粘贴到下方连接。已有 Key 可直接填写。",
					ftshareWebsite: "FtShare 官网",
					ftshareDocs: "查看 API 文档",
					welcomeTitle: "欢迎使用非凸 K 线助手",
					welcomeLead: "用自然语言查看行情、K 线、指标和标的信息。",
					welcomeItemChart: "先选择标的，再按需加载数据和分析图表。",
					welcomeItemSource: "支持 FTShare，也支持其他数据源提供标准化 OHLCV 数据。",
					welcomeItemWatchlist: "自选和分组会跨对话保留。",
					welcomeFtshareTitle: "想使用更多数据？",
					welcomeFtshareDetail: "FTShare 按套餐提供不同数据权限，具体可用能力以当前套餐和接口为准。",
					welcomeConfigure: "连接 FtShare",
					welcomeLater: "稍后设置",
					watchlist: "自选",
					watchlistEmpty: "尚未添加自选标的",
					addWatch: "加入自选",
					removeWatch: "移出自选",
					defaultGroup: "默认分组",
					newGroup: "新建分组",
					renameGroup: "重命名分组",
					save: "保存",
					groupName: "分组名称",
					groupNameRequired: "请输入分组名称",
					groupNameExists: "该分组已存在",
					create: "创建",
					cancel: "取消",
					deleteGroup: "删除分组",
					deleteGroupConfirm: "删除此分组及其中全部标的？",
					openWatchlistRail: "展开自选侧栏",
					closeWatchlistRail: "收起自选侧栏",
					rangeLabel: "时间范围",
					intervalLabel: "K 线周期",
					custom: "自定义",
					apply: "应用",
					resetZoom: "重置缩放",
					alert: "预警",
					alertPrice: "价格",
					alertNote: "备注（可选）",
					alertEmpty: "当前标的暂无预警",
					alertAdded: "已添加价格预警",
					alertRemoved: "已移除价格预警",
					addWatchAtCandle: "加入自选",
					analyzeCandle: "分析此 K 线",
					marketUpdated: "更新",
					beijingTime: "北京时间",
					delayed: "延迟",
					closed: "收盘",
					stale: "过期",
					open: "开市",
					source: "数据源",
					refresh: "刷新",
					refreshing: "正在刷新",
					retrying: "刷新失败，保留上一份有效数据并自动重试",
					compare: "对比",
					comparePlaceholder: "搜索股票、指数或 ETF",
					compareEmpty: "暂无对比标的",
					compareLimit: "最多同时添加 12 条对比走势",
					compareAmbiguous: "找到多个标的，请输入完整名称或代码",
					compareNotFound: "未找到标的，请检查名称或代码",
					comparisonRemove: "移除对比",
					comparisonAligned: "对齐走势",
					comparisonToggle: "显示或隐藏",
					compareIndexUnavailable: "当前数据源暂不支持指数 K 线对比",
					compareReturn: "相对收益",
					compareAbsolute: "绝对价格",
					relativeStrength: "相对强弱",
					excessReturn: "超额收益",
					correlation: "收益相关性",
					lastPrice: "最新价",
					comparisonPerformance: "区间涨跌",
					comparisonPerformanceHint: "以首个共同交易点为 0%",
					comparisonAbsoluteHint: "各标的独立归一化至 0-100",
					intraday: "分时",
					intradayUnavailable: "分时范围内仅支持分钟 K",
					ftshareIntradayUnavailable: "当前接入的 FTShare 接口不支持此标的的分钟 K，并非 Key 无效。请切换到 30日或更长范围。",
					drawing: "画线",
					drawingName: "名称（可选）",
					drawingEmpty: "暂无保存的画线",
					drawingTrend: "趋势线",
					drawingHorizontal: "水平线",
					drawingRect: "矩形",
					drawingFibonacci: "斐波那契",
					drawingHintOne: "点击一根 K 线设置价位",
					drawingHintTwo: "再点击一根 K 线完成绘制",
					drawingSaved: "画线已保存",
					drawingCleared: "已清除画线",
					sortManual: "手动排序",
					sortChangeDesc: "涨幅从高到低",
					sortChangeAsc: "涨幅从低到高",
					batchOpen: "打开所选",
					batchSelectAll: "全选",
					batchDelete: "删除所选",
					batchMoveTo: "移动到…",
					batchRemoved: "已删除 {count} 只",
					batchMoved: "已移动 {count} 只",
					importDone: "已导入 {count} 只",
					groupSummary: "分组总览",
					noQuote: "暂无行情",
					sourceIntroTitle: "数据源简介",
					sourceIntro: "FTShare 是默认数据源；日 K 与常用指标可直接使用，分钟 K、新闻和其他内容取决于接口与套餐。",
					sourceAutoloadTitle: "自动使用已有的 FTShare Key",
					sourceAutoload: "dsh_kline 会先复用当前 DSH 可读取的 Key（宿主环境、指定凭据文件或 DSH 的 FTShare 设置）；若没有，再使用本插件此前保存到本机的 Key。Key 不会显示或上传。",
					ftshareConfigTitle: "当前连接",
					checkAvailability: "检测接口可用性",
					changeConfig: "更改配置",
					ftshareConfigDialogTitle: "更改 FTShare 配置",
					ftshareConfigMenuTitle: "FTShare 配置",
					sourceCapabilities: "接口可用性检测",
					day: "日线",
					week: "周线",
					month: "月线",
					quarter: "季线",
					year: "年线",
					productName: "非凸 K 线助手"
				},
				en: {
					interfaceLabel: "UI",
					interfaceTab: "Workspace tab",
					interfaceTitle: "Chart interface",
					interfaceAuto: "Automatic (classic sidebar)",
					interfaceClassic: "Classic sidebar (recommended)",
					interfaceAutoHelp: "For legacy settings; the always-available classic K button remains the default.",
					interfaceClassicHelp: "Use the K button from a new conversation, with the familiar draggable right sidebar.",
					interfaceTabHelp: "Open K-line Assistant as a native tab in the updated workbench.",
					interfaceFallback: "Workspace tabs are unavailable in this host. Using the classic sidebar.",
					interfaceAutoOpen: "Open the K-line interface after analysis",
					interfaceSave: "Save and reload",
					interfaceSaveFailed: "Could not save preferences. Allow browser local storage and try again.",
					interfaceUpgrade: "K-line interface",
					interfaceUpgradeHelp: "Classic sidebar is the default; choose a workspace tab for a tabbed workflow.",
					interfaceWelcomeHint: "Change your display mode anytime using UI in the top-right corner.",
					interfaceKeep: "Keep this interface",
					interfaceChoose: "Choose an interface",
					interfaceCurrent: "Current: {preference} · Using {mode}",
					toolbarHint: "Click a candle, then another one for a range. Click annotations to cite them.",
					capDaily: "Daily K-lines",
					capIndicators: "Technical indicators",
					capMinute: "Minute K-lines",
					capNews: "News",
					capMarket: "Market data",
					capCompany: "Company data",
					capAvailable: "Available now",
					capSourceDependent: "Source dependent",
					capLocked: "Not included in current plan",
					capNotTested: "Not tested",
					range1d: "1D",
					range5d: "5D",
					range10d: "10D",
					range30d: "30D",
					rangeYtd: "YTD",
					range1y: "1Y",
					range5y: "5Y",
					keyLevels: "Key levels",
					keyLevelsLoading: "Analyzing key levels…",
					keyLevelsNeedData: "Load valid K-line data before analyzing key levels.",
					keyLevelsFailed: "Notice: key-level analysis is temporarily unavailable. Try again later.",
					keyLevelPlanTitle: "Reference levels",
					keyLevelPlanNote: "For reference",
					keyPlanSupport: "Support",
					keyPlanResistance: "Resistance",
					keyPlanBreakout: "Breakout",
					keyPlanStop: "Risk",
					keyPlanTarget: "Next resistance",
					keyPlanSupportDetail: "Watch on pullbacks",
					keyPlanResistanceDetail: "Resistance above",
					keyPlanBreakoutDetail: "Confirm after breakout",
					keyPlanStopDetail: "Reassess if broken",
					keyPlanTargetDetail: "Next resistance",
					keyPlanSave: "Draw line",
					keyPlanDrawn: "Drawn",
					keyPlanSaved: "Price line added",
					helpExamplesTitle: "Try asking",
					helpExampleOne: "Show the K-line for Zijin Mining",
					helpExampleTwo: "Analyze support and resistance for the past month",
					helpExampleThree: "Compare Zijin Mining with the CSI 300",
					helpExampleFour: "Show recent news and company information for this symbol",
					welcomeItemLevels: "Click “Key levels” when you want support and resistance analysis.",
					clear: "Clear",
					search: "Search",
					searchSubmit: "Submit search",
					searchPlaceholder: "Search symbol or name",
					searchLabel: "Search symbols",
					versionUpdates: "Version & updates",
					currentSource: "Active data source",
					sourceCapabilities: "Available capabilities",
					sourceCapabilityDaily: "Daily bars and common indicators",
					sourceCapabilityOptional: "Minute bars / news / market data / company data: source and plan dependent",
					externalSourceTitle: "Other sources",
					externalSourceDetail: "Connect another market-data source and keep using charts and indicators.",
					externalSourceHint: "Connect it through dsh first; direct switching here is not available yet.",
					sourceFreeMode: "FTShare access is tiered: free plans include basic stock K-lines; minute bars, news, and other capabilities depend on the specific API and plan.",
					themeCurrent: "Current theme",
					languageCurrent: "Current language",
					followHost: "Follow host (default)",
					themeLight: "Light",
					themeDark: "Dark",
					overviewRoleTitle: "How the plugin works",
					overviewIntro: "dsh_kline is a market-analysis plugin for dsh. dsh understands your request; the plugin loads data, performs the analysis, and presents the chart. Results are returned to the conversation.",
					overviewStepOne: "Ask in the dsh conversation, for example: “Show a symbol’s K-line and analyze its key levels.”",
					overviewStepTwo: "The plugin loads the data and analyzes K-lines, technical indicators, and support/resistance levels.",
					overviewStepThree: "The chart opens on the right and the conclusion appears in the conversation; you can continue with other ranges and indicators.",
					overviewCapabilitiesTitle: "What it can do",
					overviewCapabilityOne: "View quotes and K-lines across daily, weekly, monthly, and other intervals.",
					overviewCapabilityTwo: "Use MA, MACD, KDJ, BOLL, RSI, ATR, VWAP, and volume indicators.",
					overviewCapabilityThree: "Identify and mark support, resistance, and other key price levels to help review trends and ranges.",
					overviewCapabilityFour: "Explore range statistics, symbol comparisons, watchlists, alerts, and drawings.",
					overviewCapabilityFive: "FTShare is the default source, while other sources can provide market data too.",
					overviewStartTitle: "Get started",
					overviewStart: "Ask for an analysis in dsh, or find a symbol in the top search bar; select it to open the chart.",
					feedbackDescription: "Found a problem or have an idea? Send us feedback.",
					feedbackOpen: "Submit feedback / 提交反馈",
					feedbackPrivacy: "This opens GitHub; you choose what information to submit.",
					helpWorkflow: "How to use",
					helpStepOne: "Enter a symbol or name in the top search bar and press Enter to find it.",
					helpStepTwo: "Click a symbol to load market data and analysis.",
					helpStepThree: "1D/5D require minute bars; switch to 30-day or check the FTShare plan when they are unavailable.",
					helpStepFour: "Watchlists and groups are stored in this browser and are not synced automatically across devices.",
					updateDescription: "View the current version, change history, and release notes.",
					indicators: "Indicators",
					indicatorHeading: "Indicators",
					drawingWorkbench: "Draw",
					canvasZoom: "Chart zoom",
					moreTools: "More tools",
					apply: "Apply",
					maNote: "moving avg",
					vwapNote: "volume weighted",
					volNote: "volume",
					macdNote: "momentum",
					kdjNote: "stochastic",
					bollNote: "bands",
					rsiNote: "strength",
					atrNote: "volatility",
					maPeriods: "MA periods (comma-separated)",
					volumeMa: "VOL MA period",
					bollPeriod: "BOLL period",
					bollStd: "BOLL std. dev.",
					rsiPeriod: "RSI period",
					atrPeriod: "ATR period",
					volume: "Vol",
					volumeUnit: "Volume unit",
					switchVolume: "Switch volume unit",
					noResults: "No matching symbols",
					searching: "Searching…",
					loading: "Loading candles…",
					fetchingData: "Fetching market data…",
					renderingChart: "Updating chart…",
					dataReady: "Market data ready",
					dataFailed: "Market data unavailable",
					retry: "Retry",
					sessionOpen: "Open",
					sessionClose: "Close",
					intradayRangeFallback: "{range} minute history is unavailable; switched to 1D",
					switchToLight: "Switch to light mode",
					switchToDark: "Switch to dark mode",
					percentAxis: "Change %",
					resizeCanvas: "Resize chart height",
					closeTab: "Close tab",
					chartTabs: "Chart tabs",
					level: "Level",
					securityTabs: "Security content",
					chart: "Chart",
					news: "News",
					company: "Company",
					overview: "Overview",
					financials: "Financials",
					holders: "Holders",
					latestFinancials: "Key financials",
					majorHolders: "Major holders",
					noWorkspaceData: "This view is waiting for normalized data from the source",
					workspaceLoading: "Loading news and company information from the current source…",
					workspaceReady: "News and company information updated",
					workspaceUnavailable: "Notice: the current source has not provided news or company data",
					workspaceDataHint: "Notice: the current source has not provided this information",
					externalDataHint: "Other sources can be connected; available features depend on what they provide",
					marketTickerUnavailable: "Market data will appear when a source is connected",
					sourceEastmoneyFree: "Eastmoney free quotes",
					sourceTencentFree: "Tencent free quotes",
					openIndexChart: "Open {name} chart",
					friendlyNotice: "Notice",
					ftshareMinuteKeyRequired: "FTShare free data does not include minute bars. Set FTSHARE_API_KEY and retry.",
					help: "Help",
					helpTitle: "How to use",
					helpVersion: "Current version",
					helpRelease: "View releases and updates",
					localPreview: "Local preview",
					newsUnavailable: "Notice: the current source has not provided news data",
					newsUnavailableHint: "Connect a source that supports news to view updates here.",
					newsEmpty: "No news is available for this symbol",
					newsEmptyHint: "Try again later or switch to a source that supports news.",
					companyUnavailable: "Notice: the current source has not provided company data",
					companyUnavailableHint: "Connect a source that supports company information to view it here.",
					companyEmpty: "No company information is available for this symbol",
					companyEmptyHint: "Try again later or switch to a source that supports company information.",
					settingsTitle: "Settings",
					closeSettings: "Close settings",
					language: "Language",
					theme: "Theme",
					dataSource: "Data source",
					settingsSourceHint: "Capabilities depend on the active source.",
					sourceConnected: "Connected",
					sourceUnavailable: "Waiting for source",
					localDataTitle: "Local data",
					localDataDescription: "Watchlists, groups, drawings, and price markers are saved in this browser. Export a backup or import it on another device.",
					exportLocalData: "Export local data",
					importLocalData: "Import local data",
					localDataExported: "Local data exported",
					localDataImported: "Local data imported",
					localDataInvalid: "The file format is invalid; nothing was imported.",
					ftshareConfigTitle: "FTShare connection",
					ftshareManage: "Manage FTShare configuration",
					testCurrentConnection: "Test current connection",
					configureAndTest: "Configure & test",
					clearConfig: "Clear",
					ftshareApiKeyPlaceholder: "Paste FTSHARE_API_KEY (optional)",
					ftshareApiKeyLabel: "FTShare API Key",
					ftsharePersist: "Save on this device (recommended)",
					ftshareConfigNote: "Only configurations readable by the current DSH service are reused. The plugin does not scan other apps, .env files, shell configuration, or keychains.",
					ftshareConfigured: "FTShare API Key configured and connection succeeded",
					ftshareConfiguredSaved: "Configured and saved; it will be reused after restart",
					ftshareCleared: "The FTShare configuration saved by this plugin was cleared",
					ftshareStatusConfigured: "Installed · API Key configured",
					ftshareStatusConfiguredSaved: "Installed · Saved for reuse after restart",
					ftshareStatusEnvironment: "Connected automatically · Host environment",
					ftshareStatusExternalFile: "Connected automatically · Specified credential file",
					ftshareStatusSettingsBridge: "Connected automatically · DSH FTShare settings",
					ftshareStatusSession: "Connected · Current process only",
					ftshareStatusAnonymous: "Installed · Free data mode",
					ftshareStatusMissing: "FTShare SDK not installed",
					ftshareHintEnvironment: "The current DSH service already has FTSHARE_API_KEY. It is never shown, saved, or cleared by the plugin.",
					ftshareHintExternalFile: "The current DSH service reads the key from a specified credential file; manage it in the host.",
					ftshareHintSettingsBridge: "The key comes from the DSH FTShare settings page; the plugin never shows or clears it.",
					ftshareHintPluginStore: "This key was securely saved locally by the plugin and can be cleared here.",
					ftshareHintSession: "This key works only for the current DSH process and is lost after restart.",
					ftshareHintAnonymous: "No FTShare key readable by the current DSH service was detected; basic free capability remains available.",
					ftshareConfigTesting: "Testing FTShare connection…",
					ftshareConfigFailed: "FTShare connection failed. Check the API Key or try again later.",
					ftshareConfigInvalid: "Enter an API Key, or click Clear to restore free mode.",
					ftshareConfigProcessOnly: "This configuration applies only to the current dsh process",
					ftshareAccount: "Sign in / Register",
					ftshareConnectSteps: "Sign in to get an API key, then paste it below to connect. Already have a key? Enter it directly.",
					ftshareWebsite: "FtShare website",
					ftshareDocs: "View API docs",
					welcomeTitle: "Welcome to dsh_kline",
					welcomeLead: "Use natural language to explore quotes, K-lines, indicators, and symbol information.",
					welcomeItemChart: "Choose a symbol first, then load data and chart analysis when needed.",
					welcomeItemSource: "FTShare is supported, and other sources can provide normalized OHLCV rows.",
					welcomeItemWatchlist: "Watchlists and groups are saved in this browser.",
					welcomeFtshareTitle: "Need more data?",
					welcomeFtshareDetail: "FTShare access is tiered; minute bars, news, market data, and fundamentals depend on the specific API and plan.",
					welcomeConfigure: "Connect FtShare",
					welcomeLater: "Later",
					watchlist: "Watchlist",
					watchlistEmpty: "No symbols in watchlist",
					addWatch: "Add to watchlist",
					removeWatch: "Remove from watchlist",
					defaultGroup: "Default",
					newGroup: "New group",
					renameGroup: "Rename group",
					save: "Save",
					groupName: "Group name",
					groupNameRequired: "Enter a group name",
					groupNameExists: "That group already exists",
					create: "Create",
					cancel: "Cancel",
					deleteGroup: "Delete group",
					deleteGroupConfirm: "Delete this group and all of its symbols?",
					openWatchlistRail: "Open watchlist sidebar",
					closeWatchlistRail: "Close watchlist sidebar",
					rangeLabel: "Range",
					intervalLabel: "Interval",
					custom: "Custom",
					apply: "Apply",
					resetZoom: "Reset zoom",
					alert: "Alerts",
					alertPrice: "Price",
					alertNote: "Note (optional)",
					alertEmpty: "No alerts for this symbol",
					alertAdded: "Price alert added",
					alertRemoved: "Price alert removed",
					addWatchAtCandle: "Add to watchlist",
					analyzeCandle: "Analyze this candle",
					marketUpdated: "Updated",
					beijingTime: "Beijing time",
					delayed: "Delayed",
					closed: "Closed",
					stale: "Stale",
					open: "Open",
					source: "Source",
					refresh: "Refresh",
					refreshing: "Refreshing",
					retrying: "Refresh failed; keeping the last valid data and retrying",
					compare: "Compare",
					comparePlaceholder: "Search stocks, indexes or ETFs",
					compareEmpty: "No comparison symbols",
					compareLimit: "Up to 12 comparison lines",
					compareAmbiguous: "Multiple symbols found; enter a full name or ticker",
					compareNotFound: "Symbol not found; check the name or ticker",
					comparisonRemove: "Remove comparison",
					comparisonAligned: "Aligned trends",
					comparisonToggle: "Show or hide",
					compareIndexUnavailable: "Index comparison is unavailable with the current data source",
					compareReturn: "Relative return",
					compareAbsolute: "Absolute price",
					relativeStrength: "Relative strength",
					excessReturn: "Excess return",
					correlation: "Return correlation",
					lastPrice: "Last price",
					comparisonPerformance: "Period return",
					comparisonPerformanceHint: "First shared point = 0%",
					comparisonAbsoluteHint: "Each symbol normalized to 0-100",
					intraday: "Intraday",
					intradayUnavailable: "Minute candles only for this range",
					ftshareIntradayUnavailable: "The connected FTShare endpoint does not support minute bars for this symbol; this does not mean the key is invalid. Choose 30-day or longer.",
					drawing: "Draw",
					drawingName: "Name (optional)",
					drawingEmpty: "No saved drawings",
					drawingTrend: "Trend line",
					drawingHorizontal: "Horizontal line",
					drawingRect: "Rectangle",
					drawingFibonacci: "Fibonacci",
					drawingHintOne: "Click a candle to set the level",
					drawingHintTwo: "Click another candle to finish",
					drawingSaved: "Drawing saved",
					drawingCleared: "Drawings cleared",
					sortManual: "Manual order",
					sortChangeDesc: "Change: high to low",
					sortChangeAsc: "Change: low to high",
					batchOpen: "Open selected",
					batchSelectAll: "Select all",
					batchDelete: "Delete selected",
					batchMoveTo: "Move to…",
					batchRemoved: "Removed {count}",
					batchMoved: "Moved {count}",
					importDone: "Imported {count}",
					groupSummary: "Group overview",
					noQuote: "No quote",
					sourceIntroTitle: "Data source",
					sourceIntro: "FTShare is the default source. Daily bars and common indicators are available; minute bars, news, and other data depend on the endpoint and plan.",
					sourceAutoloadTitle: "Automatically reuse an existing FTShare key",
					sourceAutoload: "At startup, dsh_kline first reuses a key readable by the current DSH service (host environment, a specified credential file, or the DSH FTShare settings); if none is available, it uses a key previously saved by this plugin. Keys are never shown or uploaded.",
					ftshareConfigTitle: "Current connection",
					checkAvailability: "Check API availability",
					changeConfig: "Change configuration",
					ftshareConfigDialogTitle: "Change FTShare configuration",
					ftshareConfigMenuTitle: "FTShare configuration",
					sourceCapabilities: "API availability checks",
					day: "Daily",
					week: "Weekly",
					month: "Monthly",
					quarter: "Quarterly",
					year: "Yearly",
					productName: "FtAI K-Line"
				}
			};
			function t(key) {
				return UI_COPY[viewLanguage]?.[key] || UI_COPY.zh[key] || key;
			}
			Object.assign(UI_COPY.zh, {
				searchUnavailable: "搜索暂不可用，请重试。",
				settingsMenuOverview: "简介与指引",
				settingsMenuFeedback: "反馈",
				settingsMenuDisplay: "图表显示",
				settingsPriceColors: "涨跌颜色",
				settingsColorsChina: "红涨绿跌（A股）",
				settingsColorsGlobal: "绿涨红跌（国际）",
				ftshareProbeBoth: "日 K 和分钟 K 均可用。",
				ftshareProbeDailyKey: "日 K 可用；分钟 K 需要有效 API Key 和相应权限。",
				ftshareProbeDailyPlan: "日 K 可用；当前套餐未开通分钟 K。",
				ftshareProbeDailyOnly: "日 K 可用；分钟 K 尚未验证成功。",
				ftshareProbeNone: "尚未验证到可用行情，请检查连接。",
				ftshareProbeInvalidKey: "API Key 校验失败，请检查后重试。",
				ftshareProbeAuthRequired: "请配置有效 API Key 后重试。",
				ftshareProbePlanLimited: "当前套餐未开通此项数据能力。",
				ftshareProbeRateLimited: "请求过于频繁，请稍后重试。",
				ftshareProbeUnavailable: "FTShare 暂时无法连接，请稍后重试。",
				ftshareProbeMissingSdk: "FTShare SDK 未安装。",
				ftshareProbeSaveFailed: "无法保存本机配置。",
				ftshareProbeExternalKey: "此凭据由宿主管理，请在宿主设置中修改。",
				market: "市场",
				sector: "板块",
				marketPulse: "市场脉搏",
				marketPulseHint: "涨跌停、资金流与热门板块，按当前数据权限展示。",
				sectorLinkage: "板块与同类股",
				sectorLinkageHint: "行业归属、行业资金与可用的同类公司。",
				capitalEvents: "资金与事件",
				capitalEventsHint: "个股资金流与涨跌停等交易事件。",
				intelligenceLoading: "正在加载市场与标的情报…",
				intelligenceUnavailable: "当前数据源暂未返回板块、资金或事件信息。",
				intelligenceNotApplicable: "该类标的不适用个股板块与资金事件分析。",
				marketLoading: "正在加载全市场信息…",
				marketUnavailable: "当前数据源暂未返回全市场信息。",
				marketIndices: "主要指数",
				marketIndicesHint: "中国内地、香港与美国的核心市场指数；点击即可打开对应 K 线。",
				marketIndicesUnavailable: "主要指数暂未返回；请稍后使用顶部刷新重试。",
				marketCN: "中国内地",
				marketCNHint: "A股",
				marketHK: "香港",
				marketHKHint: "港股",
				marketUS: "美国",
				marketUSHint: "美股",
				marketIndustryHint: "按主力资金和涨跌表现排序的热门行业。",
				sectorLoading: "正在加载当前标的的板块信息…",
				peerStocksUnavailable: "当前数据源已返回行业，但暂未提供可用的同类公司名单。",
				industryFlowUnavailable: "当前数据源暂未返回该行业的资金记录。",
				workspaceLoadFailed: "资料加载失败",
				workspacePartial: "部分资料暂未加载，已保留可用内容。",
				workspaceRefreshHint: "可使用底部刷新按钮重试。",
				workspaceRateLimitSummary: "部分资料正在重新加载，已保留可用内容。",
				workspaceUnsupported: "当前插件尚未接入此类资料，并非确认数据源没有数据。",
				workspaceNotApplicable: "指数不适用上市公司财报或股东资料。",
				workspaceRateLimited: "数据源请求限流，请稍后重新加载。",
				workspaceAuthRequired: "此项资料需要有效 API Key 及对应权限；不影响其他免费资料。",
				workspaceRequestFailed: "暂时无法取得资料，请重试；持续失败时请反馈错误详情。",
				workspaceUpstreamFailed: "FTShare 此项数据服务暂时不可用，请稍后重试。",
				workspaceConnectionFailed: "暂时无法连接数据服务，请检查连接后重试。",
				workspaceSdkMismatch: "当前插件与数据接口不兼容，请升级插件后重试。",
				workspaceRequestRejected: "数据接口拒绝了此项请求，请反馈标的代码以便排查。",
				workspaceStale: "已保留上次加载的内容，数据可能不是最新。",
				workspaceRetry: "重新加载资讯",
				workspaceReloading: "正在重新加载…",
				workspaceReloadingHint: "正在向数据源请求最新资料，请稍候。",
				workspaceRefreshCompany: "刷新资料",
				workspaceKeyInvalid: "API Key 校验失败，请在 FTShare 配置中更新 Key。",
				workspaceAccessDenied: "当前 Key 无权访问此项资料，请确认该接口的权限或配额。",
				workspaceTimeout: "资料请求超时，请重试；若持续超时，请检查数据服务运行状态。",
				workspaceLastAttempt: "最近请求",
				workspaceLastSuccess: "上次成功加载",
				workspaceNewsUpdated: "资讯已更新",
				workspaceCompanyUpdated: "公司资料已更新",
				clearAnnotations: "清除绘图",
				clearCancel: "取消",
				clearConfirmAction: "清除",
				clearConfirmMessage: "清除 {symbol} 当前图上的 {drawn} 个图形或标注？",
				clearNone: "当前图没有可清空的绘图或标注。",
				clearNotReady: "图表尚未就绪，请加载后再清空。",
				clearChanged: "图表内容已变化，请重新打开清空确认。",
				clearAllDone: "当前图绘图与标注已清空",
				clearInProgress: "正在清空并核对绘图…",
				keyLevelsInsufficient: "关键点位分析至少需要 5 根有效 K 线，请扩大时间范围。",
				keyLevelsEmpty: "分析完成：当前数据未识别出有效支撑或压力点位。",
				keyLevelBars: "根K线",
				keyLevelCountMeaning: "邻近根数不代表确认次数",
				keyLevelsLocalFailed: "关键点位计算失败，请检查本地服务连接后重试。",
				keyLevelsCancelled: "图表已变更，本次分析已取消。",
				levelMenu: "点位",
				levelMenuAria: "点位标注",
				levelScopeNote: "参考价位不会自动画线，点击“画线”才会添加到图上。",
				levelPricePlaceholder: "价格（留空取最新价）",
				levelNamePlaceholder: "名称，如 突破位/止损位",
				levelNotePlaceholder: "备注（可选）",
				addLevelBtn: "+ 价位线",
				addAtCandleBtn: "K线标注",
				cancelPlaceMode: "取价/标注模式已取消",
				customLevelTitle: "我的标注",
				autoLevelTitle: "自动参考点位",
				emptyCustomLevels: "暂无手动标注：填价格点「+ 价位线」，或在图上一键标注。",
				emptyAutoLevels: "暂无自动参考：点击「重新分析点位」生成候选。",
				levelLineHint: "已在图上取价：点一根 K 线，在该价位生成水平线；点「+ 价位线」取消。",
				levelMarkerHint: "已在图上取标注点：点一根 K 线放置文本标注；点「K线标注」取消。",
				levelLineAdded: "已添加自定义价位线",
				levelMarkerAdded: "已添加文本标注",
				levelRemoved: "已删除点位",
				levelDelete: "删除点位",
				levelsCleared: "已清空我的点位",
				madeMine: "已转为自定义点位",
				toMine: "转我的",
				reanalyzeLevelsBtn: "重新分析点位",
				clearMarksDone: "已清空分析标注与选区",
				clearMarksNone: "没有可清除的分析标注"
			});
			Object.assign(UI_COPY.en, {
				searchUnavailable: "Search is unavailable. Try again.",
				settingsMenuOverview: "Overview & guide",
				settingsMenuFeedback: "Feedback",
				settingsMenuDisplay: "Chart layout",
				settingsPriceColors: "Price colors",
				settingsColorsChina: "Red up, green down (China)",
				settingsColorsGlobal: "Green up, red down (global)",
				ftshareProbeBoth: "Daily and minute bars are available.",
				ftshareProbeDailyKey: "Daily bars are available; minute bars require a valid API key and access.",
				ftshareProbeDailyPlan: "Daily bars are available; minute bars are not included in the current plan.",
				ftshareProbeDailyOnly: "Daily bars are available; minute bars could not be verified.",
				ftshareProbeNone: "No market data could be verified. Check the connection.",
				ftshareProbeInvalidKey: "API key validation failed. Check the key and try again.",
				ftshareProbeAuthRequired: "Configure a valid API key and try again.",
				ftshareProbePlanLimited: "This data is not included in the current plan.",
				ftshareProbeRateLimited: "Too many requests. Try again later.",
				ftshareProbeUnavailable: "FTShare is temporarily unavailable. Try again later.",
				ftshareProbeMissingSdk: "FTShare SDK is not installed.",
				ftshareProbeSaveFailed: "Could not save the local configuration.",
				ftshareProbeExternalKey: "This credential is managed by the host. Change it in the host settings.",
				market: "Market",
				sector: "Sector",
				marketPulse: "Market pulse",
				marketPulseHint: "Breadth, capital flow and hot sectors, subject to the active data plan.",
				sectorLinkage: "Sector & peers",
				sectorLinkageHint: "Industry, industry flow and available peer companies.",
				capitalEvents: "Capital & events",
				capitalEventsHint: "Stock capital flow and trading-event context.",
				intelligenceLoading: "Loading market and security intelligence…",
				intelligenceUnavailable: "The current source has not returned sector, capital-flow or event data.",
				intelligenceNotApplicable: "This instrument does not use equity sector or event analysis.",
				marketLoading: "Loading market overview…",
				marketUnavailable: "The current source has not returned market-wide information.",
				marketIndices: "Major indices",
				marketIndicesHint: "Core mainland China, Hong Kong and US indices. Select one to open its chart.",
				marketIndicesUnavailable: "Major indices are temporarily unavailable. Use the refresh button above to retry.",
				marketCN: "Mainland China",
				marketCNHint: "A-shares",
				marketHK: "Hong Kong",
				marketHKHint: "HK equities",
				marketUS: "United States",
				marketUSHint: "US equities",
				marketIndustryHint: "Hot industries ranked by capital flow and price performance.",
				sectorLoading: "Loading this symbol's sector context…",
				peerStocksUnavailable: "The source returned the industry, but no usable peer-company list is available.",
				industryFlowUnavailable: "The source has not returned capital-flow records for this industry.",
				workspaceLoadFailed: "Information could not be loaded",
				workspacePartial: "Some information could not be loaded. Available content is retained.",
				workspaceRefreshHint: "Use the refresh button below to retry.",
				workspaceRateLimitSummary: "Some information is retrying; available content is retained.",
				workspaceUnsupported: "This information is not integrated in the plugin yet; it may still be available from the provider.",
				workspaceNotApplicable: "Company financials and shareholders do not apply to an index.",
				workspaceRateLimited: "Provider rate limit reached. Please retry later.",
				workspaceAuthRequired: "This section requires a valid API key and appropriate access. Other free information is unaffected.",
				workspaceRequestFailed: "Information is temporarily unavailable. Retry, or report the error if it persists.",
				workspaceUpstreamFailed: "This FTShare data service is temporarily unavailable. Please retry later.",
				workspaceConnectionFailed: "Unable to connect to the data service. Check your connection and retry.",
				workspaceSdkMismatch: "The plugin is incompatible with this data endpoint. Please upgrade the plugin.",
				workspaceRequestRejected: "The data endpoint rejected this request. Report the symbol for investigation.",
				workspaceStale: "Previously loaded content is retained and may be out of date.",
				workspaceRetry: "Reload news",
				workspaceReloading: "Reloading…",
				workspaceReloadingHint: "Requesting the latest information from the data provider. Please wait.",
				workspaceRefreshCompany: "Refresh information",
				workspaceKeyInvalid: "API key validation failed. Update the key in FTShare configuration.",
				workspaceAccessDenied: "This key cannot access this data. Check the endpoint permissions or quota.",
				workspaceTimeout: "The information request timed out. Retry, or check the data service if this continues.",
				workspaceLastAttempt: "Last request",
				workspaceLastSuccess: "Last successful load",
				workspaceNewsUpdated: "News updated",
				workspaceCompanyUpdated: "Company information updated",
				clearAnnotations: "Clear drawings",
				clearCancel: "Cancel",
				clearConfirmAction: "Clear",
				clearConfirmMessage: "Clear {drawn} drawings or marks from {symbol}?",
				clearNone: "No drawings or annotations to clear on this chart.",
				clearNotReady: "Chart is not ready. Load it before clearing.",
				clearChanged: "Chart content changed. Reopen the clear confirmation.",
				clearAllDone: "Drawings and annotations cleared from this chart",
				clearInProgress: "Clearing and checking drawings…",
				keyLevelsInsufficient: "At least 5 valid candles are needed. Expand the date range.",
				keyLevelsEmpty: "Analysis complete: no valid support or resistance levels found.",
				keyLevelBars: "bars",
				keyLevelCountMeaning: "Nearby bars are not confirmations",
				keyLevelsLocalFailed: "Key-level calculation failed. Check the local service connection and retry.",
				keyLevelsCancelled: "Chart changed; this analysis was cancelled.",
				levelMenu: "Levels",
				levelMenuAria: "Level annotations",
				levelScopeNote: "Reference levels stay off the chart until you choose Draw line.",
				levelPricePlaceholder: "Price (blank = latest)",
				levelNamePlaceholder: "Name e.g. breakout / stop",
				levelNotePlaceholder: "Note (optional)",
				addLevelBtn: "+ Level",
				addAtCandleBtn: "Mark @ candle",
				cancelPlaceMode: "Pick/mark mode cancelled",
				customLevelTitle: "My marks",
				autoLevelTitle: "Auto reference levels",
				emptyCustomLevels: "No manual marks yet: enter a price and add a level, or tap a candle on the chart.",
				emptyAutoLevels: "No auto references yet: choose Re-analyze levels to generate candidates.",
				levelLineHint: "Picking on chart: click a candle to place a level line there; click “+ Level” to cancel.",
				levelMarkerHint: "Marking on chart: click a candle to drop a text marker; click “Mark @ candle” to cancel.",
				levelLineAdded: "Custom level line added",
				levelMarkerAdded: "Text marker added",
				levelRemoved: "Level removed",
				levelDelete: "Delete level",
				levelsCleared: "My levels cleared",
				madeMine: "Moved to my levels",
				toMine: "Keep mine",
				reanalyzeLevelsBtn: "Re-analyze levels",
				clearMarksDone: "Analysis annotations and selection cleared",
				clearMarksNone: "No analysis annotations to clear"
			});
			Object.assign(UI_COPY.zh, {
				marketPulseHint: "涨跌停、最新大盘资金与行业主力资金，按当前数据权限展示。",
				capitalEventsHint: "个股主力资金与涨跌停等交易事件。",
				companyPage: "公司",
				newsPage: "资讯",
				marketOverview: "市场概览",
				industryHeat: "行业热度",
				dragon: "龙虎榜",
				marketDirections: "板块排行",
				marketIndustry: "板块",
				marketConcept: "概念",
				marketRankings: "股票排行",
				marketRankHot: "人气",
				marketRankSurging: "飙升",
				marketAbnormalTrading: "龙虎榜",
				currentIndustry: "所属行业",
				peerStocks: "同类股",
				relatedEtfs: "相关 ETF",
				relatedEtfsHint: "行业 ETF 与市场参考 ETF；点击即可打开行情。",
				stockCapital: "个股资金",
				tradingEvents: "交易事件",
				companyProfile: "公司画像",
				financialSnapshot: "财务表现",
				ownershipSnapshot: "股东与筹码"
			});
			Object.assign(UI_COPY.en, {
				marketPulseHint: "Limit moves, latest broad-market flow and industry capital flow, subject to the active data plan.",
				capitalEventsHint: "Stock main-capital flow and trading-event context.",
				companyPage: "Company",
				newsPage: "News",
				marketOverview: "Market overview",
				industryHeat: "Industry heat",
				dragon: "Dragon-Tiger List",
				marketDirections: "Hot boards",
				marketIndustry: "Boards",
				marketConcept: "Concepts",
				marketRankings: "Stock leaders",
				marketRankHot: "Popular",
				marketRankSurging: "Surging",
				marketAbnormalTrading: "Unusual trading",
				currentIndustry: "Current industry",
				peerStocks: "Peer stocks",
				relatedEtfs: "Related ETFs",
				relatedEtfsHint: "Industry and market-reference ETFs. Select one to open its chart.",
				stockCapital: "Stock capital flow",
				tradingEvents: "Trading events",
				companyProfile: "Company profile",
				financialSnapshot: "Financial snapshot",
				ownershipSnapshot: "Ownership"
			});
			Object.assign(UI_COPY.zh, {
				sourceIntro: "未配置 FTShare Key 时，A 股可尝试 BaoStock，港美股可尝试腾讯免费日 K；分钟 K、新闻等按接口和权限提供。",
				sourceFreeMode: "注册免费的 FTShare Key 后可使用套餐允许的个股 K 线；分钟 K、新闻等按接口和套餐提供。",
				ftshareStatusAnonymous: "未配置 API Key",
				ftshareHintAnonymous: "沪深 A 股历史日 K 可尝试 BaoStock 备用源；更多行情请配置 FTShare Key。",
				ftshareConfigInvalid: "请输入 API Key，或关闭此配置窗口。",
				ftshareApiKeyPlaceholder: "粘贴 FTSHARE_API_KEY",
				ftshareMinuteKeyRequired: "分钟 K 需要有效 Key 和相应套餐权限；请检查数据源配置。",
				welcomeFtshareDetail: "沪深 A 股历史日 K 可使用免 Key 备用源；分钟 K 和更多数据按 FTShare 套餐提供。",
				noKeyStockData: "本次免费历史行情暂不可用。可重试，或在设置中配置 FTShare Key。",
				freeStockUnavailable: "BaoStock 与腾讯备用源暂未返回这只股票的历史 K 线，请稍后重试。",
				ftshareNoKeyConnection: "FTShare 未配置 Key；沪深 A 股历史日 K 可尝试 BaoStock。",
				configureDataSource: "配置数据源",
				marketBoardsUnavailable: "板块数据暂不可用，指数行情仍可正常使用。",
				marketBoardsNoKey: "当前为免 Key 模式，尚未接入板块排行数据；可继续搜索标的、查看可用 K 线和指数。板块数据需配置具备相应权限的 FTShare Key。",
				marketBoardsAccessLimited: "当前凭据或套餐无权访问板块数据；请检查接口权限。标的搜索和已可用的行情不受影响。",
				ftshareAnonymousLimited: "当前匿名访问无权使用此接口。可配置具备相应权限的 FTShare Key，或使用其他数据源。",
				ftshareRequestRejected: "数据接口拒绝了请求，请检查标的市场、代码和参数；这不表示 Key 无效。"
			});
			Object.assign(UI_COPY.en, {
				sourceIntro: "Without an FTShare key, A-share daily history can use BaoStock and HK/US daily history can use Tencent. Minute bars and news depend on source access.",
				sourceFreeMode: "Register a free FTShare key for stock candles allowed by your plan. Minute bars, news, and other data depend on the endpoint and plan.",
				ftshareStatusAnonymous: "API key not configured",
				ftshareHintAnonymous: "Historical daily A-share bars can use BaoStock; configure an FTShare key for broader coverage.",
				ftshareConfigInvalid: "Enter an API key, or close this configuration window.",
				ftshareApiKeyPlaceholder: "Paste FTSHARE_API_KEY",
				ftshareMinuteKeyRequired: "Minute bars require a valid key and access under your plan. Check Data source settings.",
				welcomeFtshareDetail: "Historical daily A-share bars can use the key-less fallback. Minute bars and more data depend on the FTShare plan.",
				noKeyStockData: "Free historical data is temporarily unavailable. Retry or configure an FTShare key in Settings.",
				freeStockUnavailable: "BaoStock and the Tencent fallback did not return historical candles for this stock. Please retry later.",
				ftshareNoKeyConnection: "No FTShare key is configured; historical daily A-share bars can use BaoStock.",
				configureDataSource: "Configure data source",
				marketBoardsUnavailable: "Board rankings are unavailable; major indices remain available.",
				marketBoardsNoKey: "Key-less mode has no board-ranking feed. Search symbols and use available charts and indices. Rankings need an FTShare key with access to that endpoint.",
				marketBoardsAccessLimited: "The current credentials or plan cannot access board rankings. Check endpoint access; symbol search and available quotes remain usable.",
				ftshareAnonymousLimited: "Anonymous access cannot use this endpoint. Configure an FTShare key with access, or use another source.",
				ftshareRequestRejected: "The data endpoint rejected the request. Check the market, symbol and parameters; this does not mean the key is invalid."
			});
			const RANGE_COPY = {
				zh: {
					statistics: "区间统计",
					startTime: "开始时间",
					endTime: "结束时间",
					volume: "成交量",
					detail: "区间明细",
					return: "区间涨跌",
					amplitude: "振幅",
					drawdown: "最大回撤",
					bars: "K线数",
					days: "日历天",
					upDown: "阳/阴",
					start: "起点",
					end: "终点",
					openClose: "开/收",
					highLow: "高/低",
					streak: "连涨/连跌",
					averageVolume: "均量",
					pickNext: "（再点终点）",
					calculating: "区间统计中…",
					failed: "区间统计失败",
					updating: "更新指标…",
					redrawFailed: "重绘失败"
				},
				en: {
					statistics: "Range statistics",
					startTime: "Start time",
					endTime: "End time",
					volume: "Volume",
					detail: "Range details",
					return: "Period return",
					amplitude: "Amplitude",
					drawdown: "Max drawdown",
					bars: "Bars",
					days: "Calendar days",
					upDown: "Up/down",
					start: "Start",
					end: "End",
					openClose: "Open/close",
					highLow: "High/low",
					streak: "Up/down streak",
					averageVolume: "Average volume",
					pickNext: " (click the end point)",
					calculating: "Calculating range…",
					failed: "Range calculation failed",
					updating: "Updating indicators…",
					redrawFailed: "Redraw failed"
				}
			};
			function rt(key) {
				return RANGE_COPY[viewLanguage]?.[key] || RANGE_COPY.zh[key] || key;
			}
			const COMPANY_LABELS = {
				"代码": "Symbol",
				"名称": "Name",
				"所属行业": "Industry",
				"上市市场": "Market",
				"上市日期": "Listed",
				"员工人数": "Employees",
				"官网": "Website",
				"历史财务": "Historical financials",
				"单位": "Unit",
				"报告期": "Period",
				"营业收入": "Revenue",
				"净利润": "Net income",
				"毛利率": "Gross margin",
				"经营现金流": "Operating cash flow",
				"股东": "Holder",
				"持股数": "Shares",
				"持股比例": "Ownership",
				"变动": "Change",
				"截至": "As of",
				"未声明": "Not specified"
			};
			function ct(label) {
				return viewLanguage === "en" ? COMPANY_LABELS[label] || label : label;
			}
			function saveWorkspacePreferences() {
				window.__DSH_KLINE_REPORT_CONTEXT__?.();
				try {
					window.localStorage?.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify({
						version: 12,
						symbol: currentSymbol || null,
						name: currentName || null,
						interval: currentInterval,
						rangeKey: currentRangeKey,
						customRangeStart,
						customRangeEnd,
						language: languagePreference,
						theme: userThemeOverride || "host",
						colorMode,
						volumeUnit,
						canvasHeight: canvasBaseHeightOverride,
						indicators: {
							maVisible,
							emaVisible,
							vwapVisible,
							volVisible,
							macdVisible,
							kdjVisible,
							bollVisible,
							rsiVisible,
							atrVisible,
							config: indicatorConfig
						},
						watchlistRailOpen,
						priceAlerts,
						comparisons: comparisonSeries.map((item) => ({
							symbol: item.symbol,
							name: item.name,
							visible: item.visible !== false
						})),
						userDrawings,
						customLevels,
						analysisLevels,
						rangePickStart,
						rangePickEnd
					}));
				} catch {}
			}
			function loadWorkspacePreferences() {
				try {
					const parsed = JSON.parse(window.localStorage?.getItem(WORKSPACE_STORAGE_KEY) || "null");
					if (!parsed || ![
						1,
						2,
						3,
						4,
						5,
						6,
						7,
						8,
						9,
						10,
						11,
						12
					].includes(parsed.version)) return;
					if ([
						"day",
						"week",
						"month",
						"quarter",
						"year"
					].includes(parsed.interval)) currentInterval = parsed.interval;
					if (parsed.rangeKey === "10d") currentRangeKey = "30d";
					else if (RANGE_PRESETS[parsed.rangeKey]) currentRangeKey = parsed.rangeKey;
					if (Number(parsed.version) < 10) currentRangeKey = "ytd";
					customRangeStart = typeof parsed.customRangeStart === "string" ? parsed.customRangeStart : "";
					customRangeEnd = typeof parsed.customRangeEnd === "string" ? parsed.customRangeEnd : "";
					if (Number(parsed.version) >= 12) {
						if ([
							"host",
							"zh",
							"en"
						].includes(parsed.language)) languagePreference = parsed.language;
						if (!hostThemeOverride && ["light", "dark"].includes(parsed.theme)) userThemeOverride = parsed.theme;
					}
					if (["a-share", "international"].includes(parsed.colorMode)) {
						colorMode = parsed.colorMode;
						document.documentElement.dataset.colorMode = colorMode;
					}
					if (["wan", "k"].includes(parsed.volumeUnit)) volumeUnit = parsed.volumeUnit;
					canvasBaseHeightOverride = restoreCanvasHeight(parsed.canvasHeight);
					const indicators = parsed.indicators || {};
					const migrateIndicatorDefaults = Number(parsed.version) < 9;
					const visibilitySetters = {
						maVisible: (value) => {
							maVisible = value;
						},
						emaVisible: (value) => {
							emaVisible = value;
						},
						vwapVisible: (value) => {
							vwapVisible = value;
						},
						volVisible: (value) => {
							volVisible = value;
						},
						macdVisible: (value) => {
							macdVisible = value;
						},
						kdjVisible: (value) => {
							kdjVisible = value;
						},
						bollVisible: (value) => {
							bollVisible = value;
						},
						rsiVisible: (value) => {
							rsiVisible = value;
						},
						atrVisible: (value) => {
							atrVisible = value;
						}
					};
					if (migrateIndicatorDefaults) {
						maVisible = true;
						emaVisible = false;
						vwapVisible = false;
						volVisible = true;
						macdVisible = true;
						kdjVisible = false;
						bollVisible = false;
						rsiVisible = false;
						atrVisible = false;
					} else for (const [key, setter] of Object.entries(visibilitySetters)) if (typeof indicators[key] === "boolean") setter(indicators[key]);
					if (indicators.config && typeof indicators.config === "object") {
						const config = indicators.config;
						if (Array.isArray(config.maPeriods)) indicatorConfig.maPeriods = config.maPeriods.map(Number).filter((value) => Number.isInteger(value) && value >= 2 && value <= 200).slice(0, 6);
						for (const key of [
							"emaPeriod",
							"volumeMa",
							"bollPeriod",
							"bollStd",
							"rsiPeriod",
							"atrPeriod"
						]) if (Number.isFinite(Number(config[key]))) indicatorConfig[key] = Number(config[key]);
					}
					watchlistRailOpen = Boolean(parsed.watchlistRailOpen);
					if (Array.isArray(parsed.priceAlerts)) priceAlerts = parsed.priceAlerts.filter((alert) => alert && alert.symbol && Number.isFinite(Number(alert.price))).slice(0, MAX_PRICE_ALERTS).map((alert) => ({
						id: String(alert.id || `${alert.symbol}:${alert.price}`),
						symbol: String(alert.symbol),
						price: Number(alert.price),
						note: String(alert.note || "").slice(0, 32)
					}));
					if (Array.isArray(parsed.comparisons)) comparisonRestores = parsed.comparisons.filter((item) => item?.symbol).slice(0, MAX_COMPARISONS).map((item) => ({
						symbol: String(item.symbol),
						name: String(item.name || item.symbol),
						visible: item.visible !== false
					}));
					if (Array.isArray(parsed.userDrawings)) userDrawings = parsed.userDrawings.filter((item) => item?.symbol && item?.type && Array.isArray(item?.points)).slice(0, MAX_USER_DRAWINGS).map((item) => ({
						id: String(item.id || `${item.type}:${item.symbol}`),
						symbol: String(item.symbol),
						type: String(item.type),
						name: String(item.name || "").slice(0, 32),
						points: item.points.slice(0, 2).map((point) => ({
							time: Number(point.time),
							price: Number(point.price)
						})).filter((point) => Number.isFinite(point.time) && Number.isFinite(point.price))
					})).filter((item) => item.points.length >= (item.type === "horizontal" ? 1 : 2));
					if (Array.isArray(parsed.customLevels)) customLevels = normalizeCustomLevels(parsed.customLevels);
					if (Array.isArray(parsed.analysisLevels)) analysisLevels = normalizeAutoLevels(parsed.analysisLevels);
					if (parsed.symbol) String(parsed.symbol), String(parsed.name || parsed.symbol);
					if (window.__DSH_KLINE_RESTORED__) {
						rangePickStart = parsed.rangePickStart || null;
						rangePickEnd = parsed.rangePickEnd || null;
					}
				} catch {}
			}
			let indicatorConfig = {
				maPeriods: [
					5,
					10,
					20,
					30,
					60
				],
				emaPeriod: 20,
				volumeMa: 5,
				bollPeriod: 20,
				bollStd: 2,
				rsiPeriod: 14,
				atrPeriod: 14
			};
			function rememberAnalysisCommands(payload) {
				const structured = payload?.structuredContent || payload || {};
				if (!Array.isArray(structured.chartCommands)) return;
				lastMarks = [];
				lastLines = [];
				lastHorizontalLines = [];
				lastAgentTrendLines = [];
				lastAgentChannels = [];
				lastAgentRectangles = [];
				lastAgentFibonacci = [];
				lastAgentPolylines = [];
				lastAgentAnnotations = [];
				lastAgentSeriesLines = [];
				lastAgentPriceBands = [];
				lastAgentPriceSticks = [];
				lastAgentPricePatterns = [];
				lastAgentNineCounts = [];
				for (const cmd of structured.chartCommands) {
					if (cmd.type === "TEXT_MARKER") lastMarks.push(cmd);
					if (cmd.type === "DRAW_TREND_LINE") lastLines.push(cmd);
					if (cmd.type === "DRAW_HORIZONTAL_LINE") lastHorizontalLines.push(cmd);
					if (cmd.type === "DRAW_AGENT_TREND_LINE") lastAgentTrendLines.push(cmd);
					if (cmd.type === "DRAW_AGENT_CHANNEL") lastAgentChannels.push(cmd);
					if (cmd.type === "DRAW_AGENT_RECTANGLE") lastAgentRectangles.push(cmd);
					if (cmd.type === "DRAW_AGENT_FIBONACCI") lastAgentFibonacci.push(cmd);
					if (cmd.type === "DRAW_AGENT_POLYLINE") lastAgentPolylines.push(cmd);
					if (cmd.type === "DRAW_AGENT_ANNOTATION") lastAgentAnnotations.push(cmd);
					if (cmd.type === "DRAW_AGENT_SERIES_LINE") lastAgentSeriesLines.push(cmd);
					if (cmd.type === "DRAW_AGENT_PRICE_BAND") lastAgentPriceBands.push(cmd);
					if (cmd.type === "DRAW_AGENT_PRICE_STICKS") lastAgentPriceSticks.push(cmd);
					if (cmd.type === "DRAW_AGENT_PRICE_PATTERN") lastAgentPricePatterns.push(cmd);
					if (cmd.type === "DRAW_AGENT_NINE_COUNT") lastAgentNineCounts.push(cmd);
				}
			}
			const CHART_BASE_HEIGHT = 560;
			const CANVAS_BASE_MIN_HEIGHT = 280;
			const CANVAS_BASE_MAX_HEIGHT = 1280;
			const PANE_SHRINK_STEP = 56;
			const DEFAULT_PANE_HEIGHTS = {
				vol: 132,
				macd: 172,
				kdj: 148,
				rsi: 132,
				atr: 120
			};
			const PANE_HEIGHTS = { ...DEFAULT_PANE_HEIGHTS };
			let indicatorPaneOrder = Object.keys(DEFAULT_PANE_HEIGHTS);
			let paneBaseHeightLock = null;
			let hoveredIndicatorPane = null;
			const collapsedIndicatorPanes = /* @__PURE__ */ new Set();
			const maximizedIndicatorPanes = /* @__PURE__ */ new Set();
			const PANE_LAYOUTS = {
				candle: {
					id: "candle_pane",
					gap: {
						top: 64,
						bottom: .1
					}
				},
				vol: {
					id: "vol_pane",
					gap: {
						top: 48,
						bottom: .1
					}
				},
				macd: {
					id: "macd_pane",
					gap: {
						top: 72,
						bottom: .1
					}
				},
				kdj: {
					id: "kdj_pane",
					gap: {
						top: 48,
						bottom: .1
					}
				},
				rsi: {
					id: "rsi_pane",
					gap: {
						top: 48,
						bottom: .1
					}
				},
				atr: {
					id: "atr_pane",
					gap: {
						top: 48,
						bottom: .1
					}
				}
			};
			const CHART_AXIS_FONT_SIZE = 12;
			let rangePickStart = null;
			let rangePickEnd = null;
			let rangePickOverlayId = null;
			function hostDocumentElement() {
				return globalThis.document?.documentElement || null;
			}
			function hostLanguage() {
				const host = hostDocumentElement();
				return [
					host?.lang,
					host?.getAttribute?.("data-locale"),
					host?.getAttribute?.("data-language"),
					globalThis.navigator?.language
				].some((value) => /^zh(?:-|$)/i.test(String(value || ""))) ? "zh" : "en";
			}
			function hostTheme() {
				const host = hostDocumentElement();
				const appearance = [
					host?.dataset?.theme,
					host?.dataset?.colorScheme,
					host?.getAttribute?.("data-color-scheme"),
					host?.className
				].join(" ").toLowerCase();
				if (/dark/.test(appearance)) return "dark";
				if (/light/.test(appearance)) return "light";
				const colorScheme = globalThis.getComputedStyle?.(host || globalThis.document?.body)?.colorScheme || "";
				if (/dark/.test(colorScheme)) return "dark";
				return globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
			}
			function currentTheme() {
				return hostThemeOverride || userThemeOverride || hostTheme();
			}
			function applyTheme() {
				const theme = currentTheme();
				if (document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
				refreshChartTheme();
				syncThemeToggle();
			}
			async function setTheme(theme) {
				userThemeOverride = theme === "host" ? null : theme === "dark" ? "dark" : "light";
				applyTheme();
				if (lastChartPayload) await applyChartCommands(lastChartPayload);
				saveWorkspacePreferences();
			}
			/** The palette of the panel around this view; `undefined` means follow the document. */
			function setHostTheme(theme) {
				hostThemeOverride = theme === "light" || theme === "dark" ? theme : null;
				applyTheme();
				if (lastChartPayload) applyChartCommands(lastChartPayload).catch(console.warn);
			}
			function syncThemeToggle() {
				const control = document.getElementById("themeToggle");
				if (!control) return;
				control.value = userThemeOverride || "host";
				control.setAttribute("aria-label", t("theme"));
			}
			function syncHostPreferences() {
				if (!userThemeOverride) {
					const previous = document.documentElement.dataset.theme;
					applyTheme();
					if (previous && previous !== currentTheme() && lastChartPayload) applyChartCommands(lastChartPayload).catch(console.warn);
				}
				if (languagePreference === "host" && hostLanguage() !== viewLanguage) setLanguage("host", { persist: false }).catch(console.warn);
			}
			function observeHostPreferences() {
				const host = hostDocumentElement();
				if (!host || !globalThis.MutationObserver) return;
				hostPreferenceObserver?.disconnect();
				hostPreferenceObserver = new globalThis.MutationObserver(syncHostPreferences);
				hostPreferenceObserver.observe(host, {
					attributes: true,
					attributeFilter: [
						"class",
						"lang",
						"data-theme",
						"data-color-scheme",
						"data-locale",
						"data-language"
					]
				});
				hostThemeMediaQuery = globalThis.matchMedia?.("(prefers-color-scheme: dark)") || null;
				hostThemeMediaQuery?.addEventListener?.("change", syncHostPreferences);
			}
			function syncColorModeControl() {
				const control = document.getElementById("colorModeToggle");
				if (control) control.value = colorMode;
			}
			function setColorMode(mode) {
				colorMode = mode === "international" ? "international" : "a-share";
				document.documentElement.dataset.colorMode = colorMode;
				syncColorModeControl();
				refreshChartTheme();
				saveWorkspacePreferences();
			}
			Object.assign(UI_COPY.zh, {
				multiDraw: "多图",
				drawSelected: "绘制所选",
				descendingChannel: "下降通道",
				ascendingChannel: "上升通道",
				drawingDragHint: "拖动圆点调整",
				savedIndicators: "可保存指标",
				savedIndicatorHint: "保存后成为当前图的独立对象，与上方显示开关分别管理。",
				indicatorAdded: "已添加的指标",
				emaNote: "指数均线",
				emaPeriod: "EMA 周期",
				levelScope: "参考价位不会自动画线，点击“画线”才会添加到图上。",
				automaticReferences: "自动参考",
				myLevelMarks: "手动添加",
				drawingTool: "工具",
				maDays: "均线天数（2–200）",
				bollWidth: "带宽（越大越宽）",
				channelMidline: "显示通道中线",
				repickAll: "手动选点",
				findCandidates: "自动查找近期候选",
				savedShapes: "已绘图形",
				legacyShapes: "旧版图形（可查看、删除）",
				deleteLegacyShape: "删除旧版图形",
				drawHorizontal: "水平线",
				drawTrend: "趋势线",
				drawChannel: "平行通道",
				drawRectangle: "平台框",
				drawFibonacci: "斐波那契",
				drawAbc: "ABC",
				drawDoubleTop: "双顶",
				drawDoubleBottom: "双底",
				drawHeadShouldersTop: "头肩顶",
				drawHeadShouldersBottom: "头肩底",
				drawPlatformStatus: "平台突破／失效",
				drawNineCount: "九转计数",
				observedDailyBars: "观察日线根数",
				displayedDailyBars: "显示最近日线根数",
				drawingName: "名称",
				drawingColor: "颜色",
				drawingStyleOptional: "名称与颜色（可选）",
				colorBlue: "蓝",
				colorOrange: "橙",
				colorRed: "红",
				colorGreen: "绿",
				drawingPrice: "价位",
				drawingMoreSettings: "设置",
				drawingRatios: "斐波那契比例（逗号分隔）",
				drawingFill: "平台填充",
				drawingShow: "显示",
				drawingHide: "隐藏",
				drawingUpdate: "更新",
				drawingDelete: "删除"
			});
			Object.assign(UI_COPY.en, {
				multiDraw: "Multiple",
				drawSelected: "Draw selected",
				descendingChannel: "Descending channel",
				ascendingChannel: "Ascending channel",
				drawingDragHint: "Drag a handle to adjust",
				savedIndicators: "Saved indicators",
				savedIndicatorHint: "Saved objects belong to this chart and are separate from display switches above.",
				indicatorAdded: "Added indicators",
				emaNote: "Exponential average",
				emaPeriod: "EMA period",
				levelScope: "Reference levels stay off the chart until you choose Draw line.",
				automaticReferences: "Automatic references",
				myLevelMarks: "Add manually",
				drawingTool: "Tool",
				maDays: "Moving-average days (2–200)",
				bollWidth: "Band width (larger is wider)",
				channelMidline: "Show channel midline",
				repickAll: "Pick anchors manually",
				findCandidates: "Find recent candidates",
				savedShapes: "Saved shapes",
				legacyShapes: "Legacy shapes (view or delete)",
				deleteLegacyShape: "Delete legacy shape",
				drawHorizontal: "Horizontal line",
				drawTrend: "Trend line",
				drawChannel: "Parallel channel",
				drawRectangle: "Platform box",
				drawFibonacci: "Fibonacci",
				drawAbc: "ABC",
				drawDoubleTop: "Double top",
				drawDoubleBottom: "Double bottom",
				drawHeadShouldersTop: "Head and shoulders top",
				drawHeadShouldersBottom: "Head and shoulders bottom",
				drawPlatformStatus: "Platform breakout / failure",
				drawNineCount: "Nine Count",
				observedDailyBars: "Daily bars to inspect",
				displayedDailyBars: "Recent daily bars to show",
				drawingName: "Name",
				drawingColor: "Color",
				drawingStyleOptional: "Name and color (optional)",
				colorBlue: "Blue",
				colorOrange: "Orange",
				colorRed: "Red",
				colorGreen: "Green",
				drawingPrice: "Price",
				drawingMoreSettings: "Settings",
				drawingRatios: "Fibonacci ratios (comma separated)",
				drawingFill: "Platform fill",
				drawingShow: "Show",
				drawingHide: "Hide",
				drawingUpdate: "Update",
				drawingDelete: "Delete"
			});
			function syncLanguageControls() {
				syncCanvasHeightControls();
				document.documentElement.lang = viewLanguage === "en" ? "en" : "zh-CN";
				document.querySelectorAll(".inline-panel-collapse").forEach((button) => {
					button.title = viewLanguage === "zh" ? "收起" : "Collapse";
					button.setAttribute("aria-label", button.title);
				});
				const values = {
					toolbarHint: t("toolbarHint"),
					clearBtn: viewLanguage === "en" ? "Clear" : "清除",
					indicatorHeading: t("indicatorHeading"),
					applyIndicatorBtn: t("apply"),
					applyCustomRangeBtn: t("apply"),
					watchlistRailHeading: t("watchlist"),
					customRangeBtn: t("custom"),
					brandProduct: t("productName"),
					alertMenuBtn: t("alert"),
					contextAddWatchBtn: t("addWatchAtCandle"),
					contextAnalyzeBtn: t("analyzeCandle"),
					compareMenuBtn: t("compare"),
					drawingMenuBtn: t("drawing"),
					levelMenuBtn: t("levelMenu"),
					reanalyzeLevelsBtn: t("reanalyzeLevelsBtn"),
					watchlistBatchOpenBtn: t("batchOpen"),
					watchlistBatchAllBtn: t("batchSelectAll"),
					watchlistBatchDeleteBtn: t("batchDelete"),
					watchlistBatchMoveSelect: t("batchMoveTo"),
					groupDialogTitle: t("newGroup"),
					groupDialogCancel: t("cancel"),
					groupDialogSubmit: t("create"),
					ftshareConfigureBtn: t("configureAndTest"),
					ftshareClearBtn: t("clearConfig")
				};
				for (const [id, value] of Object.entries(values)) {
					const el = document.getElementById(id);
					if (el) el.textContent = value;
				}
				document.getElementById("clearPopover")?.setAttribute("aria-label", t("clearAnnotations"));
				document.querySelectorAll("[data-i18n]").forEach((el) => {
					el.textContent = t(el.dataset.i18n);
				});
				const input = document.getElementById("symbolSearchInput");
				if (input) {
					input.placeholder = t("searchPlaceholder");
					input.setAttribute("aria-label", t("searchLabel"));
				}
				const ftshareHeader = document.getElementById("ftshareHeaderLink");
				if (ftshareHeader) {
					ftshareHeader.title = t("ftshareWebsite");
					ftshareHeader.setAttribute("aria-label", t("ftshareWebsite"));
				}
				const ftshareInput = document.getElementById("ftshareApiKeyInput");
				if (ftshareInput) {
					ftshareInput.placeholder = t("ftshareApiKeyPlaceholder");
					ftshareInput.setAttribute("aria-label", t("ftshareApiKeyLabel"));
				}
				const languageSelect = document.getElementById("languageToggle");
				if (languageSelect) {
					languageSelect.value = languagePreference;
					languageSelect.setAttribute("aria-label", t("language"));
				}
				const settingsButton = document.getElementById("settingsBtn");
				if (settingsButton) {
					settingsButton.title = t("settingsTitle");
					settingsButton.setAttribute("aria-label", t("settingsTitle"));
				}
				document.getElementById("settingsPopover")?.setAttribute("aria-label", t("settingsTitle"));
				document.getElementById("colorModeToggle")?.setAttribute("aria-label", t("settingsPriceColors"));
				const settingsCloseButton = document.getElementById("settingsCloseBtn");
				if (settingsCloseButton) {
					settingsCloseButton.title = t("closeSettings");
					settingsCloseButton.setAttribute("aria-label", t("closeSettings"));
				}
				const versionValue = document.getElementById("settingsVersionValue");
				if (versionValue) versionValue.textContent = DSH_KLINE_VERSION;
				const helpPopover = document.getElementById("helpPopover");
				if (helpPopover) helpPopover.setAttribute("aria-label", t("helpTitle"));
				renderHelpPopover();
				const tabs = document.getElementById("workspaceTabs");
				if (tabs) tabs.setAttribute("aria-label", t("chartTabs"));
				document.getElementById("securityNav")?.setAttribute("aria-label", t("securityTabs"));
				document.getElementById("productBrand")?.setAttribute("aria-label", t("productName"));
				const alertButton = document.getElementById("alertMenuBtn");
				if (alertButton) {
					alertButton.title = t("alert");
					alertButton.setAttribute("aria-label", t("alert"));
				}
				const alertPrice = document.getElementById("alertPriceInput");
				if (alertPrice) {
					alertPrice.placeholder = t("alertPrice");
					alertPrice.setAttribute("aria-label", t("alertPrice"));
				}
				const alertNote = document.getElementById("alertNoteInput");
				if (alertNote) {
					alertNote.placeholder = t("alertNote");
					alertNote.setAttribute("aria-label", t("alertNote"));
				}
				const levelButton = document.getElementById("levelMenuBtn");
				if (levelButton) {
					levelButton.title = t("levelMenu");
					levelButton.setAttribute("aria-label", t("levelMenuAria"));
				}
				if (document.getElementById("levelPopover")?.classList.contains("open")) renderLevelsPanel();
				renderKeyLevelPlan();
				const compareInput = document.getElementById("compareSymbolInput");
				if (compareInput) {
					compareInput.placeholder = t("comparePlaceholder");
					compareInput.setAttribute("aria-label", t("compare"));
				}
				const drawingName = document.getElementById("drawingNameInput");
				if (drawingName) {
					drawingName.placeholder = t("drawingName");
					drawingName.setAttribute("aria-label", t("drawingName"));
				}
				const groupName = document.getElementById("groupDialogInput");
				if (groupName) {
					groupName.placeholder = t("groupName");
					groupName.setAttribute("aria-label", t("groupName"));
				}
				const sort = document.getElementById("watchlistSortSelect");
				if (sort) {
					sort.innerHTML = `<option value="manual">${escapeHtml(t("sortManual"))}</option><option value="change_desc">${escapeHtml(t("sortChangeDesc"))}</option><option value="change_asc">${escapeHtml(t("sortChangeAsc"))}</option>`;
					sort.value = watchlistSort;
				}
				document.querySelectorAll("[data-drawing-type]").forEach((button) => {
					button.textContent = t(`drawing${button.dataset.drawingType[0].toUpperCase()}${button.dataset.drawingType.slice(1)}`);
				});
				const railToggle = document.getElementById("watchlistRailToggle");
				if (railToggle) {
					const label = watchlistRailOpen ? t("closeWatchlistRail") : t("openWatchlistRail");
					railToggle.title = label;
					railToggle.setAttribute("aria-label", label);
				}
				const railClose = document.getElementById("watchlistRailCloseBtn");
				if (railClose) {
					railClose.title = t("closeWatchlistRail");
					railClose.setAttribute("aria-label", t("closeWatchlistRail"));
				}
				document.getElementById("rangeControls")?.setAttribute("aria-label", t("rangeLabel"));
				document.getElementById("intervalControls")?.setAttribute("aria-label", t("intervalLabel"));
				document.getElementById("percentAxis")?.setAttribute("aria-label", t("percentAxis"));
				document.getElementById("canvasResizer")?.setAttribute("aria-label", t("resizeCanvas"));
				document.querySelectorAll("[data-interval]").forEach((button) => {
					button.textContent = t(button.dataset.interval);
				});
				syncToggleButtons();
				syncVolumeUnitButton();
				syncThemeToggle();
				syncTimeControls();
				renderWatchlist();
				renderPriceAlerts();
				renderMarketTicker();
				renderMarketDataStatus();
				renderComparisons();
				renderUserDrawings();
				renderSecurityWorkspace();
				if (typeof workbenchState !== "undefined") {
					renderWorkbenchAnchors();
					document.getElementById("workbenchPick").textContent = workbenchCopy("手动选点", "Pick anchors manually");
					document.getElementById("workbenchCandidateBtn").textContent = workbenchCopy("绘图", "Draw");
					document.getElementById("workbenchMoreButton").textContent = workbenchCopy("设置", "Settings");
					document.getElementById("patternMoreButton").textContent = workbenchCopy("设置", "Settings");
					document.getElementById("workbenchPrice").placeholder = workbenchCopy("输入价位或点选 K 线", "Enter a price or select a candle");
					document.getElementById("workbenchName").placeholder = workbenchCopy("可选", "Optional");
					document.getElementById("patternName").placeholder = workbenchCopy("可选", "Optional");
					document.getElementById("patternManual").textContent = workbenchCopy("手动选点", "Pick anchors manually");
					if (workbenchState.mode === "patterns") {
						document.getElementById("patternBarsLabel").textContent = t(patternState.mode === "nine" ? "displayedDailyBars" : "observedDailyBars");
						document.getElementById("patternModeTitle").lastElementChild.textContent = patternState.mode === "nine" ? workbenchCopy("已收盘日线自动计数；行情变化后重算", "Counts closed daily bars; updates with the chart") : workbenchCopy("自动查找近期候选；可手动选点", "Recent candidates are found automatically; manual anchors are available");
						document.getElementById("patternAnalyze").textContent = workbenchCopy("绘图", "Draw");
						patternRenderResults();
					}
				}
				queueOverflowLayout();
			}
			async function setLanguage(nextLanguage, { persist = true } = {}) {
				const preference = ["zh", "en"].includes(nextLanguage) ? nextLanguage : "host";
				const resolvedLanguage = preference === "host" ? hostLanguage() : preference;
				const changed = resolvedLanguage !== viewLanguage;
				languagePreference = preference;
				if (!changed) {
					syncLanguageControls();
					if (persist) saveWorkspacePreferences();
					return;
				}
				viewLanguage = resolvedLanguage;
				volumeUnit = viewLanguage === "zh" ? "wan" : "k";
				try {
					kchart?.setLocale?.(viewLanguage === "en" ? "en-US" : "zh-CN");
				} catch {}
				syncLanguageControls();
				renderSettingsSource();
				if (lastFtshareSourceData) renderDataSourceStatus(lastFtshareSourceData);
				if (ftshareConfigResultForLocale) setFtshareConfigStatus(ftshareResultMessage(ftshareConfigResultForLocale), ftshareConfigResultForLocale.ok ? "success" : "error", ftshareConfigResultForLocale);
				else setFtshareConfigStatus();
				if (ftshareTestResultForLocale) setFtshareTestStatus(ftshareResultMessage(ftshareTestResultForLocale), ftshareTestResultForLocale.ok ? "success" : "error", ftshareTestResultForLocale);
				else setFtshareTestStatus();
				if (liveSourceStatus) renderLiveSourceStatus(liveSourceStatus);
				if (lastChartPayload) await applyChartCommands(lastChartPayload);
				if (currentCandles.length) renderHeader(currentName, currentSymbol, currentCandles);
				renderWorkspaceTabs();
				if (persist) saveWorkspacePreferences();
			}
			function isChinaMarketSymbol(symbol = currentSymbol) {
				const value = String(symbol || "").trim().toUpperCase();
				return /\.(XSHG|XSHE|SH|SZ|BJ|BJSE|CSI)$/.test(value) || /^(SH|SZ|BJ)\d{6}$/.test(value);
			}
			function applyMarketPalette(symbol = currentSymbol) {
				document.documentElement.dataset.market = isChinaMarketSymbol(symbol) ? "china" : "foreign";
				refreshChartTheme();
			}
			function chartColors() {
				const dark = currentTheme() === "dark";
				const css = typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement) : null;
				const cssUp = css?.getPropertyValue("--up")?.trim();
				const cssDown = css?.getPropertyValue("--down")?.trim();
				return dark ? {
					grid: "#303944",
					axis: "#aeb9c6",
					axisLine: "#3d4855",
					tooltip: "#f5f7fa",
					up: cssUp || "#ff6179",
					down: cssDown || "#20c997",
					neutral: "#97a2af",
					upBar: cssUp || "#ff6179",
					downBar: cssDown || "#20c997",
					crosshair: "#94a3b8",
					crosshairBg: "#4b5563",
					labelText: "#ffffff",
					rangeFill: "rgba(37, 135, 247, .18)",
					rangeBorder: "rgba(37, 135, 247, .78)",
					semantic: {
						danger: "#ff526f",
						warning: "#ff8a00",
						success: "#19c78a",
						info: "#24b8ff"
					},
					ma: [
						"#ff8a00",
						"#24b8ff",
						"#ed6de6",
						"#327dff",
						"#a6e3c5",
						"#c9a7ff"
					],
					ema: ["#ffd166"],
					vwap: "#ffd166",
					boll: [
						"#24b8ff",
						"#ff8a00",
						"#ed6de6"
					],
					macd: ["#ff8a00", "#24b8ff"],
					kdj: [
						"#ff8a00",
						"#24b8ff",
						"#ed6de6"
					],
					rsi: ["#ffd166"],
					atr: ["#19c78a"]
				} : {
					grid: "#edf0f4",
					axis: "#65707c",
					axisLine: "#d7dde4",
					tooltip: "#2d3743",
					up: cssUp || "#f04462",
					down: cssDown || "#00b578",
					neutral: "#8b96a3",
					upBar: cssUp || "#f04462",
					downBar: cssDown || "#00b578",
					crosshair: "#64748b",
					crosshairBg: "#475569",
					labelText: "#ffffff",
					rangeFill: "rgba(37, 135, 247, .13)",
					rangeBorder: "rgba(37, 135, 247, .68)",
					semantic: {
						danger: "#f04462",
						warning: "#ff7a00",
						success: "#00b578",
						info: "#00a5ef"
					},
					ma: [
						"#ff7a00",
						"#00a5ef",
						"#ed6de6",
						"#327dff",
						"#00a06a",
						"#805ad5"
					],
					ema: ["#d99400"],
					vwap: "#d99400",
					boll: [
						"#00a5ef",
						"#ff7a00",
						"#ed6de6"
					],
					macd: ["#ff7a00", "#00a5ef"],
					kdj: [
						"#ff7a00",
						"#00a5ef",
						"#ed6de6"
					],
					rsi: ["#e6a700"],
					atr: ["#00b578"]
				};
			}
			function chartStyles() {
				const c = chartColors();
				const intraday = isIntradayPresentation();
				const opening = Number(currentCandles[0]?.close);
				const latest = Number(currentCandles.at(-1)?.close);
				const intradayColor = Number.isFinite(opening) && Number.isFinite(latest) && latest < opening ? c.down : c.up;
				const bar = {
					upColor: c.up,
					downColor: c.down,
					noChangeColor: c.neutral,
					upBorderColor: c.up,
					downBorderColor: c.down,
					noChangeBorderColor: c.neutral,
					upWickColor: c.up,
					downWickColor: c.down,
					noChangeWickColor: c.neutral
				};
				const crosshairText = {
					backgroundColor: c.crosshairBg,
					borderColor: c.crosshairBg,
					color: c.labelText
				};
				return {
					grid: {
						horizontal: {
							color: c.grid,
							dashedValue: [3, 3]
						},
						vertical: {
							color: c.grid,
							dashedValue: [3, 3]
						}
					},
					candle: {
						type: intraday ? "area" : "candle_solid",
						bar,
						area: {
							lineSize: intraday ? 2 : 1.5,
							lineColor: intradayColor,
							value: "close",
							backgroundColor: [{
								offset: 0,
								color: `${intradayColor}08`
							}, {
								offset: 1,
								color: `${intradayColor}42`
							}]
						},
						priceMark: {
							high: { color: c.axis },
							low: { color: c.axis },
							last: {
								upColor: c.up,
								downColor: c.down,
								noChangeColor: c.neutral
							}
						},
						tooltip: {
							showRule: "none",
							showType: "standard",
							rect: {
								color: "transparent",
								borderColor: c.axisLine
							},
							text: {
								color: c.tooltip,
								size: 12
							}
						}
					},
					indicator: {
						ohlc: {
							upColor: c.upBar,
							downColor: c.downBar,
							noChangeColor: c.neutral
						},
						bars: [{
							upColor: c.upBar,
							downColor: c.downBar,
							noChangeColor: c.neutral
						}],
						lines: c.ma.map((color) => ({
							color,
							size: 1.5
						})),
						tooltip: {
							showRule: "always",
							showName: true,
							showParams: true,
							text: {
								color: c.tooltip,
								size: 12
							}
						}
					},
					xAxis: {
						axisLine: { color: c.axisLine },
						tickText: { color: c.axis },
						tickLine: { color: c.axisLine }
					},
					yAxis: {
						position: "left",
						inside: false,
						size: rightAxisGutterWidth(),
						axisLine: { color: c.axisLine },
						tickText: {
							color: c.axis,
							size: CHART_AXIS_FONT_SIZE
						},
						tickLine: { color: c.axisLine }
					},
					separator: {
						color: c.axisLine,
						size: 1,
						fill: true
					},
					crosshair: {
						show: true,
						horizontal: {
							line: {
								color: c.crosshair,
								dashedValue: [4, 4]
							},
							text: crosshairText
						},
						vertical: {
							line: {
								color: c.crosshair,
								dashedValue: [4, 4]
							},
							text: crosshairText
						}
					},
					overlay: {
						line: {
							color: c.semantic.info,
							size: 1.5
						},
						text: {
							color: c.labelText,
							backgroundColor: c.semantic.info,
							borderColor: c.semantic.info
						},
						rectText: {
							color: c.labelText,
							backgroundColor: c.semantic.info,
							borderColor: c.semantic.info
						}
					}
				};
			}
			function restoreCanvasHeight(value) {
				return typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(CANVAS_BASE_MAX_HEIGHT, Math.max(CANVAS_BASE_MIN_HEIGHT, value))) : null;
			}
			function autoChartBaseHeight(availableHeight, chromeHeight, indicatorHeight) {
				return Math.max(CANVAS_BASE_MIN_HEIGHT, Math.floor(availableHeight - chromeHeight - indicatorHeight));
			}
			function chartBaseHeight() {
				if (paneBaseHeightLock !== null && canvasBaseHeightOverride === null) return paneBaseHeightLock;
				if (canvasBaseHeightOverride === null) {
					const scroll = document.getElementById("viewScroll");
					const content = document.getElementById("viewContent");
					const wrap = document.querySelector(".chart-wrap");
					if (scroll?.clientHeight && content && wrap?.getClientRects().length) {
						const top = wrap.getBoundingClientRect().top - content.getBoundingClientRect().top;
						let footer = 1;
						for (let sibling = wrap.nextElementSibling; sibling; sibling = sibling.nextElementSibling) footer += sibling.getBoundingClientRect().height;
						const indicators = (volVisible ? PANE_HEIGHTS.vol : 0) + (macdVisible ? PANE_HEIGHTS.macd : 0) + (kdjVisible ? PANE_HEIGHTS.kdj : 0) + (rsiVisible ? PANE_HEIGHTS.rsi : 0) + (atrVisible ? PANE_HEIGHTS.atr : 0);
						return autoChartBaseHeight(scroll.clientHeight, top + footer, indicators);
					}
					return CHART_BASE_HEIGHT;
				}
				const configured = canvasBaseHeightOverride;
				const paneCount = [
					volVisible,
					macdVisible,
					kdjVisible,
					rsiVisible,
					atrVisible
				].filter(Boolean).length;
				return Math.round(Math.min(CANVAS_BASE_MAX_HEIGHT, Math.max(CANVAS_BASE_MIN_HEIGHT, configured - paneCount * PANE_SHRINK_STEP)));
			}
			function visibleCandles() {
				const range = kchart?.getVisibleRange?.();
				if (!range || !currentCandles.length) return currentCandles;
				const from = Math.max(0, Math.floor(Number(range.from) || 0));
				const to = Math.min(currentCandles.length, Math.ceil(Number(range.to) || currentCandles.length));
				return currentCandles.slice(from, Math.max(from + 1, to));
			}
			function captureChartContext(sourceSession) {
				const sourceInterval = typeof sourceCandleInterval === "string" ? sourceCandleInterval : currentInterval;
				const displayInterval = sourceInterval === "minute" ? "minute" : currentInterval;
				const sourceStep = typeof sourceCandleIntervalValue === "undefined" ? null : sourceCandleIntervalValue;
				const intervalValue = displayInterval !== "minute" ? 1 : Number.isInteger(sourceStep) && sourceStep >= 1 && sourceStep <= 240 ? sourceStep : null;
				const aligned = lastChartPayload?.symbol === currentSymbol && lastChartPayload?.interval === currentInterval && (!lastChartPayload?.range_key || lastChartPayload.range_key === currentRangeKey);
				const state = activeSecurityTab !== "chart" ? "not_chart" : openingSymbol || currentCandles.length && !aligned ? "loading" : currentSymbol && currentCandles.length ? "ready" : "empty";
				const rows = state === "ready" ? currentCandles.map((r) => ({
					time: Number(r.time),
					open: Number(r.open),
					high: Number(r.high),
					low: Number(r.low),
					close: Number(r.close),
					volume: Number(r.volume)
				})) : [];
				let viewport = { available: false };
				const range = state === "ready" ? kchart?.getVisibleRange?.() : null;
				if (range && Number.isFinite(range.from) && Number.isFinite(range.to)) {
					const actualFrom = Number.isFinite(range.realFrom) ? range.realFrom : range.from;
					const actualTo = Number.isFinite(range.realTo) ? range.realTo : range.to;
					const from = Math.max(0, Math.min(rows.length, Math.floor(actualFrom)));
					viewport = {
						available: true,
						index_from: from,
						index_to_exclusive: Math.max(from, Math.min(rows.length, Math.ceil(actualTo)))
					};
				}
				const drawings = [];
				if (state === "ready") {
					const kinds = {
						DRAW_HORIZONTAL_LINE: "horizontal_line",
						DRAW_AGENT_TREND_LINE: "trend_line",
						DRAW_AGENT_CHANNEL: "channel",
						DRAW_AGENT_RECTANGLE: "rectangle",
						DRAW_AGENT_FIBONACCI: "fibonacci_retracement",
						DRAW_AGENT_POLYLINE: "labeled_polyline",
						DRAW_AGENT_ANNOTATION: "annotation",
						DRAW_AGENT_SERIES_LINE: "series_line",
						DRAW_AGENT_PRICE_BAND: "price_band",
						DRAW_AGENT_PRICE_STICKS: "price_sticks",
						DRAW_AGENT_PRICE_PATTERN: "price_pattern",
						DRAW_AGENT_NINE_COUNT: "nine_count"
					};
					for (const [index, cmd] of (lastChartPayload?.chartCommands || []).entries()) if (kinds[cmd.type]) {
						const item = {
							id: String(cmd.id),
							kind: kinds[cmd.type],
							origin: "ai",
							name: String(cmd.label || ""),
							color: cmd.color || "info",
							interval: cmd.interval || currentInterval
						};
						if (cmd.type === "DRAW_HORIZONTAL_LINE") item.price = cmd.price;
						else if (cmd.type === "DRAW_AGENT_SERIES_LINE") {
							item.series_hash = cmd.series_hash;
							item.bar_count = cmd.bar_count;
						} else if (cmd.type === "DRAW_AGENT_PRICE_BAND") {
							item.band_hash = cmd.band_hash;
							item.bar_count = cmd.bar_count;
						} else if (cmd.type === "DRAW_AGENT_PRICE_STICKS") {
							item.sticks_hash = cmd.sticks_hash;
							item.bar_count = cmd.bar_count;
						} else if (cmd.type === "DRAW_AGENT_PRICE_PATTERN" || cmd.type === "DRAW_AGENT_NINE_COUNT") {
							item.geometry_hash = cmd.geometry_hash;
							item.bar_count = cmd.bar_count;
							item.rule_version = cmd.rule_version;
							item.as_of = cmd.as_of;
						} else if (cmd.type === "DRAW_AGENT_POLYLINE") item.points = cmd.points;
						else if (cmd.type === "DRAW_AGENT_ANNOTATION") {
							item.kind = cmd.kind;
							item.time = cmd.time;
							item.price = cmd.price;
							if (cmd.kind === "text_annotation") item.text = cmd.text;
							else if (cmd.kind === "number_annotation") item.value = cmd.value;
							else item.icon = cmd.icon;
						} else if (cmd.type === "DRAW_AGENT_RECTANGLE") for (const key of [
							"start_time",
							"end_time",
							"lower_price",
							"upper_price",
							"show_fill"
						]) item[key] = cmd[key];
						else {
							item.points = [
								cmd.from,
								cmd.to,
								...cmd.parallel ? [cmd.parallel] : []
							];
							if (cmd.type === "DRAW_AGENT_CHANNEL") item.show_midline = cmd.show_midline;
							if (cmd.type === "DRAW_AGENT_FIBONACCI") {
								item.ratios = cmd.ratios;
								item.levels = cmd.levels;
							}
						}
						drawings.push(item);
					} else if (cmd.type === "TEXT_MARKER" || cmd.type === "DRAW_TREND_LINE") {
						const points = cmd.type === "DRAW_TREND_LINE" ? [cmd.from, cmd.to] : [{
							time: cmd.time,
							price: cmd.price
						}];
						if (points.every((p) => Number.isFinite(p?.time) && Number.isFinite(p?.price))) drawings.push({
							id: "auto:" + (cmd.id || index),
							kind: cmd.type === "TEXT_MARKER" ? "text_marker" : "trend_line",
							origin: "automatic",
							name: String(cmd.label || cmd.text || ""),
							color: cmd.color || "info",
							points
						});
					}
					for (const drawing of userDrawings.filter((d) => d.symbol === currentSymbol)) drawings.push({
						id: "manual:" + drawing.id,
						kind: drawing.type,
						origin: "manual",
						name: drawing.name || "",
						points: drawing.points
					});
					for (const [origin, levels] of [["manual", customLevels], ["automatic", analysisLevels]]) for (const level of levels.filter((l) => l.symbol === currentSymbol && Number.isFinite(Number(l.price)))) drawings.push({
						id: origin + "-level:" + level.id,
						kind: "horizontal_line",
						origin,
						name: level.name || level.label || "",
						price: Number(level.price)
					});
				}
				const times = new Set(rows.map((r) => r.time));
				let selection = null;
				if (currentSelection?.symbol === currentSymbol && currentSelection?.interval === currentInterval) {
					if (currentSelection.kind === "candle" && times.has(currentSelection.candle?.time)) selection = {
						kind: "candle",
						time: currentSelection.candle.time
					};
					if (currentSelection.kind === "range" && times.has(currentSelection.range?.start_time) && times.has(currentSelection.range?.end_time)) selection = {
						kind: "range",
						start_time: currentSelection.range.start_time,
						end_time: currentSelection.range.end_time
					};
				}
				return {
					state,
					symbol: currentSymbol || "",
					name: currentName || "",
					interval: displayInterval,
					interval_value: intervalValue,
					adjust: typeof currentAdjust === "string" ? currentAdjust : "",
					source_interval: sourceInterval,
					ui_interval: currentInterval,
					display_volume_unit: volumeUnit,
					range_key: currentRangeKey,
					active_page: activeSecurityTab,
					candles: rows,
					visible_range: viewport,
					drawings,
					selection,
					drawing_selection_supported: typeof drawingSelectedCommand === "function",
					selected_drawing_id: typeof drawingSelectedCommand === "function" ? drawingSelectedCommand()?.id || null : null,
					selection_status: currentSelection && !["candle", "range"].includes(currentSelection.kind) ? "not_supported" : selection ? "selected" : "none",
					source_chart_session: /^[A-Za-z0-9_-]{32}$/.test(sourceSession || "") ? sourceSession : null,
					indicators: [
						["ma", maVisible],
						["ema", emaVisible],
						["vwap", vwapVisible],
						["vol", volVisible],
						["macd", macdVisible],
						["kdj", kdjVisible],
						["boll", bollVisible],
						["rsi", rsiVisible],
						["atr", atrVisible]
					].filter(([, visible]) => visible).map(([name]) => name),
					data_status: chartDataStatus,
					data_provenance: state === "ready" ? {
						provider: (lastChartPayload?.data_meta || lastChartPayload?.dataMeta)?.source,
						transformation: sourceInterval === displayInterval ? "none" : sourceInterval === "day" && [
							"week",
							"month",
							"quarter",
							"year"
						].includes(displayInterval) && lastChartPayload?.local_render === true ? "local_aggregation" : "unknown",
						aggregation: { timezone: typeof exchangeTimezone === "string" ? exchangeTimezone : null }
					} : null
				};
			}
			function refreshMirrorAxes() {
				const axis = document.getElementById("percentAxis");
				if (!axis || !kchart) return;
				axis.querySelectorAll(".mirror-axis-tick").forEach((tick) => tick.remove());
				const candlePane = kchart.getCandlePane?.();
				const xAxisPane = kchart.getXAxisPane?.();
				const ticks = [];
				for (const pane of kchart.getAllDrawPanes?.() || []) {
					if (!pane || pane === candlePane || pane === xAxisPane) continue;
					const bounds = pane.getBounding?.();
					const paneTicks = pane.getAxisComponent?.()?.getTicks?.() || [];
					if (!bounds || !paneTicks.length) continue;
					for (const tick of paneTicks) {
						const coord = Number(tick.coord);
						if (!Number.isFinite(coord)) continue;
						ticks.push({
							text: tick.text ?? tick.value ?? "",
							top: Number(bounds.top || 0) + coord
						});
					}
				}
				for (const tick of ticks) {
					const label = document.createElement("span");
					label.className = "mirror-axis-tick";
					label.style.top = `${tick.top}px`;
					label.textContent = String(tick.text);
					axis.append(label);
				}
			}
			function rightAxisGutterWidth() {
				const axis = document.getElementById("percentAxis");
				const labels = axis ? [...axis.querySelectorAll(".percent-tick, .mirror-axis-tick")].map((item) => String(item.textContent || "").trim()).filter(Boolean) : [];
				for (const pane of kchart?.getAllDrawPanes?.() || []) for (const tick of pane?.getAxisComponent?.()?.getTicks?.() || []) {
					const text = String(tick.text ?? tick.value ?? "").trim();
					if (text) labels.push(text);
				}
				if (!labels.length) return 60;
				const context = document.createElement("canvas").getContext("2d");
				if (!context) return 60;
				context.font = `${CHART_AXIS_FONT_SIZE}px "Segoe UI", "Noto Sans SC", sans-serif`;
				const widest = Math.max(...labels.map((label) => context.measureText(label).width));
				return Math.min(72, Math.max(52, Math.ceil(widest + 10)));
			}
			function syncRightAxisGutter() {
				const wrap = document.getElementById("percentAxis")?.parentElement;
				if (!wrap) return;
				const next = rightAxisGutterWidth();
				const previous = Number.parseFloat(getComputedStyle(wrap).getPropertyValue("--chart-right-gutter")) || 48;
				wrap.style.setProperty("--chart-right-gutter", `${next}px`);
				if (kchart && currentCandles.length > 1 && Math.abs(previous - next) > .5) {
					try {
						kchart.setStyles(chartStyles());
					} catch {}
					window.requestAnimationFrame(() => {
						kchart.resize?.();
						scheduleChartOverlayRender();
					});
				}
			}
			function refreshPercentAxis() {
				const axis = document.getElementById("percentAxis");
				if (!axis) return;
				axis.querySelectorAll(".percent-tick, .percent-axis-title").forEach((tick) => tick.remove());
				if (!kchart || currentCandles.length < 2) {
					refreshMirrorAxes();
					syncRightAxisGutter();
					axis.classList.add("visible");
					return;
				}
				const rows = visibleCandles();
				const sharedComparisonBase = comparisonSeries.some((series) => series.visible !== false) ? comparisonBaseline().shared : null;
				const reference = Number(sharedComparisonBase?.close ?? currentCandles[0]?.close);
				const prices = rows.flatMap((row) => [Number(row.high), Number(row.low)]).filter(Number.isFinite);
				if (!Number.isFinite(reference) || !prices.length) {
					refreshMirrorAxes();
					syncRightAxisGutter();
					axis.classList.add("visible");
					return;
				}
				let high = Math.max(...prices), low = Math.min(...prices);
				const padding = Math.max((high - low) * .06, reference * .002);
				high += padding;
				low -= padding;
				const height = chartBaseHeight();
				const topInset = Math.max(42, Number(PANE_LAYOUTS.candle.gap?.top) || 0);
				const usableHeight = Math.max(1, height - topInset - 26);
				axis.style.height = height + "px";
				const ticks = Array.from({ length: 5 }, (_, index) => high - (high - low) * index / 4);
				axis.innerHTML = `<span class="percent-axis-title">${escapeHtml(sharedComparisonBase ? viewLanguage === "zh" ? "累计涨跌幅" : "Cumulative %" : t("percentAxis"))}</span>${ticks.map((price, index) => {
					const pct = (price / reference - 1) * 100;
					return `<span class="percent-tick ${pct > .005 ? "up" : pct < -.005 ? "down" : "flat"}" style="top:${topInset + usableHeight * index / 4}px">${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%</span>`;
				}).join("")}`;
				refreshMirrorAxes();
				syncRightAxisGutter();
				axis.classList.add("visible");
			}
			const MIN_CHART_RENDER_WIDTH = 280;
			const VIEW_SCROLLBAR_INSET = 2;
			const VIEW_SCROLLBAR_MIN_THUMB = 40;
			let viewportMaxHeight = Math.max(1, window.innerHeight || 800);
			let lastReported = {
				w: 0,
				h: 0
			};
			let viewResizeObserver = null;
			function applyViewportHeight(context) {
				const cd = context?.containerDimensions;
				const hostHeight = Number(cd?.height) || Number(cd?.maxHeight) || 0;
				const windowHeight = Number(window.innerHeight) || 0;
				const panelHeight = window.__DSH_KLINE_EMBEDDED__ ? Number(document.documentElement?.clientHeight) || 0 : 0;
				viewportMaxHeight = Math.max(1, Math.floor(hostHeight || panelHeight || windowHeight || 800));
				const shellEl = document.getElementById("viewShell");
				if (shellEl) {
					shellEl.style.height = viewportMaxHeight + "px";
					shellEl.style.maxHeight = viewportMaxHeight + "px";
				}
			}
			function reportSize() {
				const shellEl = document.getElementById("viewShell");
				const scrollEl = document.getElementById("viewScroll");
				const w = shellEl?.scrollWidth || document.documentElement.scrollWidth || document.body.scrollWidth;
				const contentHeight = scrollEl?.scrollHeight || document.documentElement.scrollHeight || document.body.scrollHeight;
				const tickerEl = document.getElementById("marketTicker");
				const tickerHeight = tickerEl?.classList.contains("visible") ? tickerEl.offsetHeight : 0;
				const h = Math.min(contentHeight + tickerHeight, viewportMaxHeight);
				syncViewScrollbar();
				if (Math.abs(w - lastReported.w) < 1 && Math.abs(h - lastReported.h) < 1) return;
				lastReported = {
					w,
					h
				};
			}
			function syncViewScrollbar() {
				const scrollEl = document.getElementById("viewScroll");
				const rail = document.getElementById("viewScrollbar");
				const thumb = document.getElementById("viewScrollbarThumb");
				if (!scrollEl || !rail || !thumb) return;
				const scrollRange = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
				const trackLength = Math.max(0, rail.clientHeight - VIEW_SCROLLBAR_INSET * 2);
				const proportionalHeight = scrollEl.scrollHeight > 0 ? trackLength * scrollEl.clientHeight / scrollEl.scrollHeight : trackLength;
				const thumbHeight = Math.min(trackLength, Math.max(VIEW_SCROLLBAR_MIN_THUMB, proportionalHeight));
				const thumbTravel = Math.max(0, trackLength - thumbHeight);
				const thumbTop = VIEW_SCROLLBAR_INSET + (scrollRange > 0 ? scrollEl.scrollTop / scrollRange * thumbTravel : 0);
				thumb.style.height = thumbHeight + "px";
				thumb.style.transform = `translateY(${thumbTop}px)`;
				rail.setAttribute("aria-valuemax", String(Math.round(scrollRange)));
				rail.setAttribute("aria-valuenow", String(Math.round(scrollEl.scrollTop)));
			}
			function wheelDeltaPixels(event, pageSize) {
				if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16;
				if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * pageSize;
				return event.deltaY;
			}
			function initViewScrollbar() {
				const scrollEl = document.getElementById("viewScroll");
				const rail = document.getElementById("viewScrollbar");
				const thumb = document.getElementById("viewScrollbarThumb");
				if (!scrollEl || !rail || !thumb) return;
				let activePointerId = null;
				let dragStartY = 0;
				let dragStartScrollTop = 0;
				const scrollFromDrag = (event) => {
					if (event.pointerId !== activePointerId) return;
					const scrollRange = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
					const trackLength = Math.max(0, rail.clientHeight - VIEW_SCROLLBAR_INSET * 2);
					const thumbTravel = Math.max(1, trackLength - thumb.offsetHeight);
					scrollEl.scrollTop = dragStartScrollTop + (event.clientY - dragStartY) / thumbTravel * scrollRange;
				};
				const stopDrag = (event) => {
					if (event.pointerId !== activePointerId) return;
					thumb.classList.remove("dragging");
					if (thumb.hasPointerCapture(event.pointerId)) try {
						thumb.releasePointerCapture(event.pointerId);
					} catch {}
					activePointerId = null;
				};
				scrollEl.addEventListener("scroll", syncViewScrollbar, { passive: true });
				thumb.addEventListener("pointerdown", (event) => {
					if (event.button !== 0) return;
					event.preventDefault();
					event.stopPropagation();
					activePointerId = event.pointerId;
					dragStartY = event.clientY;
					dragStartScrollTop = scrollEl.scrollTop;
					thumb.classList.add("dragging");
					try {
						thumb.setPointerCapture(event.pointerId);
					} catch {}
				});
				thumb.addEventListener("pointermove", scrollFromDrag);
				thumb.addEventListener("pointerup", stopDrag);
				thumb.addEventListener("pointercancel", stopDrag);
				thumb.addEventListener("lostpointercapture", (event) => {
					if (event.pointerId !== activePointerId) return;
					thumb.classList.remove("dragging");
					activePointerId = null;
				});
				rail.addEventListener("pointerdown", (event) => {
					if (event.button !== 0 || event.target === thumb) return;
					event.preventDefault();
					const thumbRect = thumb.getBoundingClientRect();
					const direction = event.clientY < thumbRect.top ? -1 : 1;
					scrollEl.scrollBy({
						top: direction * scrollEl.clientHeight * .9,
						behavior: "auto"
					});
				});
				rail.addEventListener("wheel", (event) => {
					event.preventDefault();
					scrollEl.scrollTop += wheelDeltaPixels(event, scrollEl.clientHeight);
				}, { passive: false });
				rail.addEventListener("keydown", (event) => {
					let next = scrollEl.scrollTop;
					if (event.key === "ArrowUp") next -= 48;
					else if (event.key === "ArrowDown") next += 48;
					else if (event.key === "PageUp") next -= scrollEl.clientHeight * .9;
					else if (event.key === "PageDown") next += scrollEl.clientHeight * .9;
					else if (event.key === "Home") next = 0;
					else if (event.key === "End") next = scrollEl.scrollHeight;
					else return;
					event.preventDefault();
					scrollEl.scrollTop = next;
				});
				syncViewScrollbar();
			}
			function recalcChartHeight() {
				syncCanvasHeightControls();
				let h = chartBaseHeight();
				if (volVisible) h += PANE_HEIGHTS.vol;
				if (macdVisible) h += PANE_HEIGHTS.macd;
				if (kdjVisible) h += PANE_HEIGHTS.kdj;
				if (rsiVisible) h += PANE_HEIGHTS.rsi;
				if (atrVisible) h += PANE_HEIGHTS.atr;
				const el = document.getElementById("klineChart");
				if (el) el.style.height = h + "px";
				scheduleChartResize();
				positionPaneHoverControls();
				refreshPercentAxis();
				reportSize();
			}
			let chartResizeFrame = 0;
			function scheduleChartResize() {
				if (chartResizeFrame) window.cancelAnimationFrame(chartResizeFrame);
				chartResizeFrame = window.requestAnimationFrame(() => {
					chartResizeFrame = 0;
					const chartEl = document.getElementById("klineChart");
					if (!kchart || !chartEl || chartEl.clientWidth < MIN_CHART_RENDER_WIDTH || chartEl.clientHeight < 160) return;
					try {
						kchart.resize();
					} catch {}
					drawMaLayer();
					drawComparisonLayer();
					drawUserDrawings();
					renderDrawingInteraction();
					drawPriceAlertOverlays();
					renderIntradaySessionGuides();
					positionRangeStatsCard();
					window.__DSH_KLINE_REPORT_CONTEXT__?.();
				});
			}
			let chartOverlayFrame = 0;
			function scheduleChartOverlayRender() {
				if (chartOverlayFrame) return;
				chartOverlayFrame = window.requestAnimationFrame(() => {
					chartOverlayFrame = 0;
					maintainAutoPreviewFocus();
					drawMaLayer();
					drawComparisonLayer();
					drawUserDrawings();
					drawLevelOverlays();
					drawPriceAlertOverlays();
					renderIntradaySessionGuides();
					refreshPercentAxis();
					positionRangeStatsCard();
					renderDrawingInteraction();
					window.__DSH_KLINE_REPORT_CONTEXT__?.();
				});
			}
			function initCanvasResizer() {
				const handle = document.getElementById("canvasResizer");
				if (!handle) return;
				let activePointerId = null;
				let startY = 0;
				let startHeight = 0;
				const applyHeight = (height) => {
					canvasBaseHeightOverride = Math.round(Math.min(CANVAS_BASE_MAX_HEIGHT, Math.max(CANVAS_BASE_MIN_HEIGHT, height)));
					recalcChartHeight();
					saveWorkspacePreferences();
				};
				const resetHeight = () => {
					canvasBaseHeightOverride = null;
					recalcChartHeight();
					saveWorkspacePreferences();
				};
				document.getElementById("canvasAutoHeightBtn")?.addEventListener("click", resetHeight);
				handle.addEventListener("dblclick", resetHeight);
				syncCanvasHeightControls();
				const stop = (event) => {
					if (event.pointerId !== activePointerId) return;
					handle.classList.remove("dragging");
					if (handle.hasPointerCapture(event.pointerId)) try {
						handle.releasePointerCapture(event.pointerId);
					} catch {}
					activePointerId = null;
				};
				handle.addEventListener("pointerdown", (event) => {
					if (event.button !== 0) return;
					event.preventDefault();
					activePointerId = event.pointerId;
					startY = event.clientY;
					const paneCount = [
						volVisible,
						macdVisible,
						kdjVisible,
						rsiVisible,
						atrVisible
					].filter(Boolean).length;
					startHeight = chartBaseHeight() + paneCount * PANE_SHRINK_STEP;
					handle.classList.add("dragging");
					try {
						handle.setPointerCapture(event.pointerId);
					} catch {}
				});
				handle.addEventListener("pointermove", (event) => {
					if (event.pointerId !== activePointerId) return;
					applyHeight(startHeight + event.clientY - startY);
				});
				handle.addEventListener("pointerup", stop);
				handle.addEventListener("pointercancel", stop);
				handle.addEventListener("lostpointercapture", () => {
					handle.classList.remove("dragging");
					activePointerId = null;
				});
				handle.addEventListener("keydown", (event) => {
					const paneCount = [
						volVisible,
						macdVisible,
						kdjVisible,
						rsiVisible,
						atrVisible
					].filter(Boolean).length;
					const current = chartBaseHeight() + paneCount * PANE_SHRINK_STEP;
					if (event.key === "Escape") resetHeight();
					else if (event.key === "ArrowUp") applyHeight(current - 24);
					else if (event.key === "ArrowDown") applyHeight(current + 24);
					else if (event.key === "Home") applyHeight(CANVAS_BASE_MIN_HEIGHT);
					else if (event.key === "End") applyHeight(CANVAS_BASE_MAX_HEIGHT);
					else return;
					event.preventDefault();
				});
			}
			function syncCanvasHeightControls() {
				const button = document.getElementById("canvasAutoHeightBtn");
				if (!button) return;
				const automatic = canvasBaseHeightOverride === null;
				const english = viewLanguage === "en";
				button.textContent = english ? "Reset auto height" : "恢复自适应";
				button.disabled = automatic;
				document.getElementById("canvasHeightLabel").textContent = english ? "Chart height" : "图表高度";
				document.getElementById("canvasHeightStatus").textContent = english ? automatic ? "Fit to window" : "Manually adjusted" : automatic ? "自适应窗口" : "手动调整";
				const hint = english ? "Drag the handle below the chart to resize; double-click to fit the window." : "拖动图表底部横条可调整高度，双击横条可恢复自适应。";
				document.getElementById("canvasHeightHint").textContent = hint;
				document.getElementById("canvasResizer")?.setAttribute("title", hint);
			}
			function setChartStatus(s) {
				const el = document.getElementById("chartStatus");
				if (!s) {
					el.textContent = "";
					el.style.display = "none";
					return;
				}
				el.textContent = s;
				el.style.display = "block";
			}
			let chartLoadingHideTimer = null;
			function showChartLoading(message = t("fetchingData")) {
				const overlay = document.getElementById("chartLoadingOverlay");
				const text = document.getElementById("chartLoadingText");
				if (!overlay || !text) return;
				if (chartLoadingHideTimer) window.clearTimeout(chartLoadingHideTimer);
				chartLoadingHideTimer = null;
				overlay.classList.remove("complete", "failed");
				text.textContent = message;
				overlay.hidden = false;
			}
			function finishChartLoading(message = t("dataReady"), failed = false) {
				const overlay = document.getElementById("chartLoadingOverlay");
				const text = document.getElementById("chartLoadingText");
				if (!overlay || !text) return;
				if (chartLoadingHideTimer) window.clearTimeout(chartLoadingHideTimer);
				overlay.classList.toggle("complete", !failed);
				overlay.classList.toggle("failed", failed);
				text.textContent = message;
				overlay.hidden = false;
				chartLoadingHideTimer = window.setTimeout(() => {
					overlay.hidden = true;
					overlay.classList.remove("complete", "failed");
					chartLoadingHideTimer = null;
				}, failed ? 1800 : 900);
			}
			let activityNoticeHideTimer = null;
			function showActivityNotice(message, state = "loading") {
				if (state !== "failed") {
					dismissActivityNotice();
					return;
				}
				const notice = document.getElementById("activityNotice");
				const text = document.getElementById("activityNoticeText");
				if (!notice || !text || !message) return;
				if (activityNoticeHideTimer) window.clearTimeout(activityNoticeHideTimer);
				activityNoticeHideTimer = null;
				notice.classList.toggle("complete", state === "complete");
				notice.classList.toggle("failed", state === "failed");
				text.textContent = message;
				notice.hidden = false;
			}
			function finishActivityNotice(message, failed = false) {
				if (!failed) {
					dismissActivityNotice();
					return;
				}
				const notice = document.getElementById("activityNotice");
				if (!notice) return;
				showActivityNotice(message, failed ? "failed" : "complete");
				activityNoticeHideTimer = window.setTimeout(() => {
					notice.hidden = true;
					notice.classList.remove("complete", "failed");
					activityNoticeHideTimer = null;
				}, failed ? 2600 : 1400);
			}
			function dismissActivityNotice() {
				const notice = document.getElementById("activityNotice");
				if (!notice) return;
				if (activityNoticeHideTimer) window.clearTimeout(activityNoticeHideTimer);
				activityNoticeHideTimer = null;
				notice.hidden = true;
				notice.classList.remove("complete", "failed");
			}
			function fmt(n, d = 2) {
				return Number.isFinite(n) ? n.toFixed(Math.min(2, Math.max(0, Number(d) || 0))) : "--";
			}
			function volumeUnitDefinition() {
				return volumeUnit === "k" ? {
					key: "k",
					label: "K",
					scale: 1e3,
					nextLabel: "万"
				} : {
					key: "wan",
					label: "万",
					scale: 1e4,
					nextLabel: "K"
				};
			}
			function fmtVolumeWan(n) {
				const value = Number(n);
				if (!Number.isFinite(value)) return "--";
				const unit = volumeUnitDefinition();
				return `${Math.round(value / unit.scale).toLocaleString()}${unit.label}`;
			}
			function syncVolumeUnitButton() {
				const button = document.getElementById("volumeUnitBtn");
				if (!button) return;
				const unit = volumeUnitDefinition();
				button.textContent = unit.label;
				button.title = `${t("switchVolume")}：${unit.nextLabel}`;
				button.setAttribute("aria-label", `${t("volumeUnit")}：${unit.label}，${t("switchVolume")} ${unit.nextLabel}`);
			}
			async function toggleVolumeUnit() {
				volumeUnit = volumeUnit === "wan" ? "k" : "wan";
				syncVolumeUnitButton();
				if (lastChartPayload) await applyChartCommands(lastChartPayload);
				if (currentCandles.length) renderHeader(currentName, currentSymbol, currentCandles);
				setChartStatus(`${t("volumeUnit")}：${volumeUnitDefinition().label}`);
				window.setTimeout(() => setChartStatus(""), 900);
				saveWorkspacePreferences();
			}
			function exchangeDateParts(tsSec) {
				const seconds = Number(tsSec);
				if (!Number.isFinite(seconds) || seconds <= 0) return null;
				try {
					const parts = new Intl.DateTimeFormat("en-CA", {
						timeZone: exchangeTimezone || "Asia/Shanghai",
						year: "numeric",
						month: "2-digit",
						day: "2-digit",
						hour: "2-digit",
						minute: "2-digit",
						hourCycle: "h23"
					}).formatToParts(/* @__PURE__ */ new Date(seconds * 1e3));
					const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
					if (!value.year || !value.month || !value.day) return null;
					return value;
				} catch {
					return null;
				}
			}
			function fmtDate(tsSec) {
				const parts = exchangeDateParts(tsSec);
				return parts ? `${parts.year}-${parts.month}-${parts.day}` : "--";
			}
			function fmtTime(tsSec) {
				const parts = exchangeDateParts(tsSec);
				return parts?.hour && parts?.minute ? `${parts.hour}:${parts.minute}` : "--:--";
			}
			function candleSessionLabel(candle) {
				const session = String(candle?.session || "");
				return (viewLanguage === "zh" ? {
					pre_market: "盘前",
					regular: "常规",
					after_hours: "盘后",
					overnight: "隔夜",
					morning: "上午",
					afternoon: "下午"
				} : {
					pre_market: "Pre",
					regular: "Regular",
					after_hours: "After",
					overnight: "Overnight",
					morning: "AM",
					afternoon: "PM"
				})[session] || "";
			}
			function fmtCandleTimestamp(candleOrTime) {
				const candle = candleOrTime && typeof candleOrTime === "object" ? candleOrTime : null;
				const endTime = Number(candle?.time ?? candleOrTime);
				if (!isIntradayPresentation()) return fmtDate(endTime);
				const openTime = Number(candle?.open_time);
				const span = Number.isFinite(openTime) && openTime > 0 && openTime < endTime ? `${fmtDate(openTime)} ${fmtTime(openTime)}–${fmtTime(endTime)}` : `${fmtDate(endTime)} ${fmtTime(endTime)}`;
				const session = candleSessionLabel(candle);
				return session ? `${span} · ${session}` : span;
			}
			function chartSeriesValue(series, candle) {
				const time = Number(candle?.time);
				if (!series || !Number.isFinite(time)) return NaN;
				const map = series.map || series;
				for (const key of [
					time,
					time * 1e3,
					String(time),
					String(time * 1e3)
				]) {
					const value = Number(map?.[key]);
					if (Number.isFinite(value)) return value;
				}
				return NaN;
			}
			function renderChartWindow() {
				const row = document.getElementById("chartMetaWindow");
				if (!row) return;
				row.textContent = currentCandles.length ? `${viewLanguage === "zh" ? `图表数据：${currentCandles.length} 根` : `Chart data: ${currentCandles.length} bars`} · ${fmtCandleTimestamp(currentCandles[0])} — ${fmtCandleTimestamp(currentCandles.at(-1))}` : "";
				row.hidden = true;
				const meta = document.getElementById("chartMeta");
				if (meta) meta.title = row.textContent;
			}
			function renderChartMeta(candle = currentCandles.at(-1)) {
				renderChartWindow();
				const candleRow = document.getElementById("chartMetaCandle");
				const indicatorRow = document.getElementById("chartMetaIndicators");
				if (!candleRow || !indicatorRow) return;
				if (!candle || !Number.isFinite(Number(candle.close))) {
					candleRow.hidden = true;
					indicatorRow.hidden = true;
					candleRow.innerHTML = "";
					indicatorRow.innerHTML = "";
					return;
				}
				const labels = viewLanguage === "zh" ? [
					"时间",
					"开",
					"高",
					"低",
					"收",
					"成交量"
				] : [
					"Time",
					"Open",
					"High",
					"Low",
					"Close",
					"Volume"
				];
				const item = (label, value) => `<span class="chart-meta-value"><span class="chart-meta-label">${escapeHtml(label)}</span> ${escapeHtml(String(value))}</span>`;
				candleRow.innerHTML = [
					item(labels[0], fmtCandleTimestamp(candle)),
					item(labels[1], fmt(Number(candle.open), 2)),
					item(labels[2], fmt(Number(candle.high), 2)),
					item(labels[3], fmt(Number(candle.low), 2)),
					item(labels[4], fmt(Number(candle.close), 2)),
					item(labels[5], fmtVolumeWan(Number(candle.volume)))
				].join("");
				candleRow.hidden = false;
				const parts = [];
				if (maVisible && activeMaMaps.length) activeMaMaps.forEach((series, index) => {
					const color = chartColors().ma[index % chartColors().ma.length];
					parts.push(`<span class="chart-meta-indicator" style="color:${color}"><strong>MA${escapeHtml(series.period)}</strong> ${escapeHtml(fmt(chartSeriesValue(series, candle), 2))}</span>`);
				});
				if (emaVisible && activeIndicatorMaps.has("ema")) {
					const value = chartSeriesValue({ map: activeIndicatorMaps.get("ema").ema }, candle);
					if (Number.isFinite(value)) parts.push(`<span class="chart-meta-indicator" style="color:${chartColors().ema[0]}"><strong>EMA${escapeHtml(indicatorConfig.emaPeriod)}</strong> ${escapeHtml(fmt(value, 2))}</span>`);
				}
				if (vwapVisible && activeVwapMap) parts.push(`<span class="chart-meta-indicator" style="color:${chartColors().vwap}"><strong>VWAP</strong> ${escapeHtml(fmt(chartSeriesValue(activeVwapMap, candle), 2))}</span>`);
				const specs = [
					[
						"vol",
						volVisible,
						[["VOL", "vol"]],
						"ma"
					],
					[
						"macd",
						macdVisible,
						[
							["DIF", "dif"],
							["DEA", "dea"],
							["HIST", "hist"]
						],
						"macd"
					],
					[
						"kdj",
						kdjVisible,
						[
							["K", "k"],
							["D", "d"],
							["J", "j"]
						],
						"kdj"
					],
					[
						"boll",
						bollVisible,
						[
							["BOLL", "mid"],
							["UPPER", "upper"],
							["LOWER", "lower"]
						],
						"boll"
					],
					[
						"rsi",
						rsiVisible,
						[["RSI", "rsi"]],
						"rsi"
					],
					[
						"atr",
						atrVisible,
						[["ATR", "atr"]],
						"atr"
					]
				];
				for (const [name, visible, fields, paletteName] of specs) {
					const maps = activeIndicatorMaps.get(name);
					if (!visible || !maps) continue;
					fields.forEach(([label, key], index) => {
						const value = chartSeriesValue({ map: maps[key] }, candle);
						if (!Number.isFinite(value)) return;
						const palette = chartColors()[paletteName] || chartColors().ma;
						const color = palette[index % palette.length];
						const precision = name === "vol" ? 0 : 2;
						parts.push(`<span class="chart-meta-indicator" style="color:${color}"><strong>${label}</strong> ${escapeHtml(fmt(value, precision))}</span>`);
					});
				}
				indicatorRow.innerHTML = parts.join("");
				indicatorRow.hidden = parts.length === 0;
			}
			function escapeHtml(s) {
				return String(s).replace(/[&<>"']/g, (ch) => ({
					"&": "&amp;",
					"<": "&lt;",
					">": "&gt;",
					"\"": "&quot;",
					"'": "&#39;"
				})[ch]);
			}
			function revealAnalysisResults() {
				const target = document.getElementById("cards")?.offsetParent ? document.getElementById("cards") : document.getElementById("tables");
				if (!target) return;
				window.requestAnimationFrame(() => {
					target.scrollIntoView({
						behavior: "smooth",
						block: "start",
						inline: "nearest"
					});
					syncViewScrollbar();
				});
			}
			function currentSecurityWorkspace() {
				if (securityWorkspaceData && typeof securityWorkspaceData === "object") return securityWorkspaceData;
				return null;
			}
			function workspaceTabForSymbol(symbol = currentSymbol) {
				const id = String(symbol || "");
				return workspaceTabs.find((tab) => tab.id === id) || null;
			}
			function workspaceSectionState(data, section) {
				return String(data?.sections?.[section]?.state || "available");
			}
			function workspaceSourceText(data, section = "") {
				if (!data) return t("noWorkspaceData");
				const source = data.source || {};
				const name = typeof source === "string" ? source : source.name || source.provider || t("source");
				const stamp = typeof source === "object" ? source.updated_at || source.updatedAt || "" : "";
				const status = data.sections?.[section];
				const label = status?.retained ? t("workspaceLastSuccess") : status?.state === "error" ? t("workspaceLastAttempt") : "";
				return `${name}${stamp ? ` · ${label ? `${label}: ` : ""}${stamp}` : ""}`;
			}
			function workspaceSourceFooter(data, section = "") {
				if (!data?.source) return "";
				const retainedAt = data.sections?.[section]?.retained_at;
				if (retainedAt) data = {
					...data,
					source: {
						...data.source,
						updated_at: retainedAt
					}
				};
				return `<footer class="insight-source-footer"><span class="insight-source${data?.source?.status === "mock" ? " mock" : ""}">${escapeHtml(t("source"))} ${escapeHtml(workspaceSourceText(data, section))}</span></footer>`;
			}
			function syncSecurityNavigation(data = currentSecurityWorkspace()) {
				const labelMap = {
					market: t("market"),
					dragon: t("dragon"),
					chart: t("chart"),
					sector: t("sector"),
					news: t("newsPage"),
					company: t("companyPage")
				};
				document.querySelectorAll("[data-security-tab]").forEach((button) => {
					const tab = button.dataset.securityTab;
					const active = tab === activeSecurityTab;
					button.classList.toggle("active", active);
					button.setAttribute("aria-selected", String(active));
					button.textContent = labelMap[tab] || tab;
				});
			}
			function metricMarkup(metrics = []) {
				return `<div class="company-metrics">${metrics.map((metric) => `<div class="company-metric"><span class="company-metric-label">${escapeHtml(ct(metric.label || "--"))}</span><span class="company-metric-value ${escapeHtml(metric.tone || "")}">${escapeHtml(metric.value || "--")}</span></div>`).join("")}</div>`;
			}
			function companyDetailGroupLabel(group) {
				if (viewLanguage !== "en") return group;
				return {
					"公司档案": "Company profile",
					"经营与资本结构": "Operations and capital",
					"股东与治理": "Ownership and governance"
				}[group] || group;
			}
			function companyDetailSections(details) {
				const groups = /* @__PURE__ */ new Map();
				for (const detail of Array.isArray(details) ? details : []) {
					const label = String(detail?.label || "").trim();
					const value = String(detail?.value ?? "").trim();
					if (!label || !value || value === "--") continue;
					const group = String(detail?.group || "经营与资本结构");
					if (!groups.has(group)) groups.set(group, []);
					groups.get(group).push({
						label: ct(label),
						value
					});
				}
				return [...groups.entries()].map(([group, items]) => `<section class="company-detail-section"><h3>${escapeHtml(companyDetailGroupLabel(group))}</h3><div class="company-detail-grid">${items.map((item) => `<div class="company-detail"><span class="company-detail-label">${escapeHtml(item.label)}</span><span class="company-detail-value" title="${escapeHtml(item.value)}">${escapeHtml(item.value)}</span></div>`).join("")}</div></section>`).join("");
			}
			function companyOverviewMarkup(data) {
				const overview = data.overview || {};
				const subject = currentName || overview.company_name || "--";
				const fields = [
					[ct("代码"), currentSymbol],
					[ct("名称"), subject],
					[ct("所属行业"), overview.industry],
					[ct("上市市场"), overview.market],
					[ct("上市日期"), overview.listing_date],
					[ct("员工人数"), overview.employees],
					[ct("官网"), overview.website]
				].filter(([, value]) => value && value !== "--");
				const rows = [];
				for (let index = 0; index < fields.length; index += 2) rows.push([...fields[index] || ["", ""], ...fields[index + 1] || ["", ""]]);
				const profile = rows.length ? `<table class="company-info-table"><tbody>${rows.map((row) => `<tr><th>${escapeHtml(row[0])}</th><td>${escapeHtml(row[1])}</td><th>${escapeHtml(row[2])}</th><td>${escapeHtml(row[3])}</td></tr>`).join("")}</tbody></table>` : "";
				const details = companyDetailSections(overview.details);
				const description = overview.description && overview.description !== "--" ? `<p class="company-description">${escapeHtml(overview.description)}</p>` : "";
				return `<div class="company-content">${metricMarkup(overview.metrics)}${profile}${details}${description}</div>`;
			}
			function companyFinancialsMarkup(data) {
				const financials = data.financials || {};
				const rows = Array.isArray(financials.rows) ? financials.rows : [];
				const unit = financials.unit || "未声明";
				return `<div class="company-content">${metricMarkup(financials.metrics)}<div class="company-section-heading" style="margin-top:22px"><h3>${escapeHtml(ct("历史财务"))}</h3><span>${escapeHtml(ct("单位"))}：${escapeHtml(viewLanguage === "en" && unit === "未声明" ? ct(unit) : unit)}</span></div><table class="company-data-table"><thead><tr><th>${escapeHtml(ct("报告期"))}</th><th>${escapeHtml(ct("营业收入"))}</th><th>${escapeHtml(ct("净利润"))}</th><th>${escapeHtml(ct("毛利率"))}</th><th>${escapeHtml(ct("经营现金流"))}</th></tr></thead><tbody>${rows.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
			}
			function companyHoldersMarkup(data) {
				const holders = data.holders || {};
				const items = Array.isArray(holders.items) ? holders.items : [];
				return `<div class="company-content"><div class="company-section-heading"><h3>${escapeHtml(t("majorHolders"))}</h3><span>${escapeHtml(ct("截至"))} ${escapeHtml(holders.updated_at || "--")}</span></div><div class="holder-layout"><div class="holder-summary">${items.map((item) => `<div class="holder-summary-row"><div><div class="holder-summary-name">${escapeHtml(item.name || "--")}</div><div class="holder-summary-track"><div class="holder-summary-fill" style="width:${Math.max(0, Math.min(100, Number(item.percent) || 0))}%"></div></div></div><div class="holder-summary-value">${escapeHtml(Number(item.percent).toFixed(2))}%</div></div>`).join("")}</div><table class="company-data-table"><thead><tr><th>${escapeHtml(ct("股东"))}</th><th>${escapeHtml(ct("持股数"))}</th><th>${escapeHtml(ct("持股比例"))}</th><th>${escapeHtml(ct("变动"))}</th></tr></thead><tbody>${items.map((item) => `<tr><td>${escapeHtml(item.name || "--")}</td><td>${escapeHtml(item.shares || "--")}</td><td>${escapeHtml(Number(item.percent).toFixed(2))}%</td><td class="${String(item.change || "").startsWith("-") ? "down" : "up"}">${escapeHtml(item.change || "--")}</td></tr>`).join("")}</tbody></table></div></div>`;
			}
			function workspaceSectionIsRateLimited(data, section) {
				return ((data?.sections?.[section] || {}).errors || []).some((error) => error?.code === "rate_limited");
			}
			function companySectionHasContent(data, section) {
				if (section === "overview") {
					const overview = data?.overview || {};
					return Boolean(overview.description && overview.description !== "--" || overview.listing_date && overview.listing_date !== "--" || overview.metrics?.length || overview.details?.length);
				}
				if (section === "financials") return Boolean(data?.financials?.metrics?.length || data?.financials?.rows?.length);
				if (section === "holders") return Boolean(data?.holders?.items?.length);
				return false;
			}
			function companyModuleMarkup(data, section, title, render) {
				const state = workspaceSectionState(data, section);
				const blocked = [
					"unsupported",
					"empty",
					"error",
					"not_applicable"
				].includes(state);
				if (workspaceSectionIsRateLimited(data, section)) {
					const content = companySectionHasContent(data, section) ? render(data) : "";
					return content ? `<section class="company-module"><div class="company-module-heading"><h3>${escapeHtml(title)}</h3></div>${content}</section>` : "";
				}
				const content = workspaceSectionNotice(data, section) + (blocked ? "" : render(data));
				return `<section class="company-module"><div class="company-module-heading"><h3>${escapeHtml(title)}</h3></div>${content}</section>`;
			}
			function companyWorkspaceMarkup(data) {
				return ([
					"overview",
					"financials",
					"holders"
				].filter((section) => workspaceSectionIsRateLimited(data, section)).length ? `<div class="workspace-partial-notice" role="status"><strong>${escapeHtml(t("workspaceRateLimitSummary"))}</strong></div>` : "") + ([
					companyModuleMarkup(data, "overview", t("companyProfile"), companyOverviewMarkup),
					companyModuleMarkup(data, "financials", t("financialSnapshot"), companyFinancialsMarkup),
					companyModuleMarkup(data, "holders", t("ownershipSnapshot"), companyHoldersMarkup)
				].filter(Boolean).join("") || insightEmptyMarkup(t("workspaceLoading")));
			}
			function insightEmptyMarkup(title, hint = "", action = "") {
				return `<div class="insight-empty"><strong>${escapeHtml(title)}</strong>${hint ? `<span>${escapeHtml(hint)}</span>` : ""}${action}</div>`;
			}
			function reloadIconMarkup() {
				return "<svg class=\"reload-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" aria-hidden=\"true\"><path d=\"M20 7v5h-5M20 12a8 8 0 1 1-2.3-5.7\"/></svg>";
			}
			function workspaceReloadButton(section = "news") {
				const loading = typeof securityWorkspaceLoading !== "undefined" && securityWorkspaceLoading;
				const label = t(loading ? "workspaceReloading" : section === "news" ? "workspaceRetry" : "workspaceRefreshCompany");
				return `<button class="btn workspace-reload${loading ? " loading" : ""}" type="button" data-workspace-retry="${section}" aria-busy="${loading}" ${loading ? "disabled" : ""}>${reloadIconMarkup()}<span>${escapeHtml(label)}</span></button>`;
			}
			function workspaceRefreshBar(section) {
				return `<div class="workspace-refresh-bar"><span role="status" aria-live="polite">${typeof securityWorkspaceLoading !== "undefined" && securityWorkspaceLoading ? escapeHtml(t("workspaceReloadingHint")) : ""}</span>${workspaceReloadButton(section)}</div>`;
			}
			function workspaceSectionNotice(data, section) {
				const status = data?.sections?.[section] || {};
				if (status.state === "not_applicable") return insightEmptyMarkup(t("workspaceNotApplicable"));
				if (status.state === "unsupported") return insightEmptyMarkup(t("workspaceUnsupported"));
				if (["error", "partial"].includes(status.state)) {
					const codes = (status.errors || []).map((error) => error.code);
					const reason = codes.includes("rate_limited") ? t("workspaceRateLimited") : codes.includes("invalid_key") ? t("workspaceKeyInvalid") : codes.includes("capability_limited") ? t("workspaceAccessDenied") : codes.includes("auth_required") ? t("workspaceAuthRequired") : codes.includes("unsupported") ? t("workspaceUnsupported") : codes.includes("sdk_contract_mismatch") ? t("workspaceSdkMismatch") : codes.includes("request_rejected") ? t("workspaceRequestRejected") : codes.some((code) => ["upstream_error", "ftshare_endpoint_unavailable"].includes(code)) ? t("workspaceUpstreamFailed") : codes.includes("backend_timeout") ? t("workspaceTimeout") : codes.some((code) => ["upstream_unavailable", "backend_unreachable"].includes(code)) ? t("workspaceConnectionFailed") : t("workspaceRequestFailed");
					const httpStatuses = [...new Set((status.errors || []).map((error) => Number(error.http_status)).filter((value) => Number.isInteger(value) && value >= 400 && value <= 599))];
					const hint = [
						reason,
						httpStatuses.length ? `HTTP ${httpStatuses.join(" / ")}` : "",
						status.retained ? t("workspaceStale") : "",
						t("workspaceRefreshHint")
					].filter(Boolean).join(" ");
					const retry = section === "news" ? workspaceReloadButton(section) : "";
					return insightEmptyMarkup(t(status.state === "partial" ? "workspacePartial" : "workspaceLoadFailed"), hint, retry);
				}
				if (status.state === "empty") return insightEmptyMarkup(t(section === "news" ? "newsEmpty" : "companyEmpty"), t("workspaceRefreshHint"), section === "news" ? workspaceReloadButton(section) : "");
				return "";
			}
			function intelligenceItemsMarkup(items) {
				const rows = Array.isArray(items) ? items : [];
				if (!rows.length) return "";
				return `<div class="intelligence-grid">${rows.map((item) => {
					const change = String(item?.change || "");
					const tone = intelligenceTone(item);
					const value = [String(item?.value || ""), change].filter(Boolean).join(" · ");
					return `<div class="intelligence-item"><span class="intelligence-item-title" title="${escapeHtml(item?.title || "--")}">${escapeHtml(item?.title || "--")}</span>${value ? `<span class="intelligence-item-value ${tone}">${escapeHtml(value)}</span>` : ""}${item?.detail ? `<span class="intelligence-item-detail" title="${escapeHtml(item.detail)}">${escapeHtml(item.detail)}</span>` : ""}</div>`;
				}).join("")}</div>`;
			}
			function intelligenceValueNumber(item) {
				const raw = String(item?.value || "").replace(/[,亿万%]/g, "");
				const value = Number.parseFloat(raw);
				return Number.isFinite(value) ? value : 0;
			}
			function intelligenceTone(item) {
				const explicit = String(item?.tone || "");
				if (explicit === "up" || explicit === "down") return explicit;
				const change = Number.parseFloat(String(item?.change || "").replace(/[,亿万%]/g, ""));
				if (Number.isFinite(change) && change !== 0) return change < 0 ? "down" : "up";
				const value = intelligenceValueNumber(item);
				return value < 0 ? "down" : value > 0 ? "up" : "";
			}
			function intelligenceRankMarkup(items, { limit = 6, boardAction = false } = {}) {
				const rows = (Array.isArray(items) ? items : []).slice(0, limit);
				if (!rows.length) return "";
				return `<div class="market-leaderboard intelligence-leaderboard">${rows.map((item, index) => {
					const change = String(item?.change || "");
					const tone = intelligenceTone(item);
					const boardCode = String(item?.board_code || "");
					const boardKind = String(item?.board_kind || "industry");
					const title = String(item?.title || "--");
					const detail = String(item?.detail || "资金流");
					const content = `<span class="market-leader-rank ${index < 3 ? "top" : ""}">${index + 1}</span><span class="market-leader-name" title="${escapeHtml(title)}">${escapeHtml(title)}</span><span class="market-leader-price ${tone}">${escapeHtml(String(item?.value || "--"))}</span><span class="market-leader-meta" title="${escapeHtml(detail)}">${escapeHtml(detail)}</span><span class="market-leader-change ${tone}">${escapeHtml(change || "--")}</span>`;
					return boardAction && boardCode ? `<button type="button" class="market-leader" data-market-board-code="${escapeHtml(boardCode)}" data-market-board-name="${escapeHtml(title)}" data-market-board-kind="${escapeHtml(boardKind)}">${content}</button>` : `<div class="market-leader">${content}</div>`;
				}).join("")}</div>`;
			}
			function marketBoardDetailMarkup(detail) {
				const board = detail?.board || {};
				if (!board?.name) return "";
				const history = intelligenceRankMarkup(board.history || [], { limit: 6 });
				const snapshot = board.snapshot || {};
				const value = [String(snapshot.value || ""), String(snapshot.change || "")].filter(Boolean).join(" · ");
				return `<section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(board.name)}</h3></div>${value ? `<div class="intelligence-metrics"><div class="intelligence-metric"><span class="intelligence-metric-label">主力资金</span><span class="intelligence-metric-value ${intelligenceTone(snapshot)}">${escapeHtml(value)}</span></div></div>` : ""}${history || `<p class="intelligence-note">暂无可用资金历史</p>`}</section>`;
			}
			function marketIndexGroupsMarkup(items) {
				const valid = Array.isArray(items) ? items.filter((item) => Number.isFinite(Number(item?.close)) && Number.isFinite(Number(item?.change_pct))) : [];
				const readyBySymbol = new Map(valid.map((item) => [String(item.symbol || "").toUpperCase(), item]));
				const markup = MARKET_INDEX_SLOTS.map((slot) => {
					const symbol = slot.symbol.toUpperCase();
					const item = readyBySymbol.get(symbol);
					if (!item) {
						if (marketTickerPendingSymbols.has(symbol)) return `<div class="market-index-card loading" aria-label="${escapeHtml(`${slot.name} ${t("marketLoading")}`)}"><span class="market-index-skeleton name"></span><span class="market-index-skeleton price"></span><span class="market-index-skeleton symbol"></span><span class="market-index-skeleton change"></span></div>`;
						return "";
					}
					const change = Number(item.change_pct);
					const tone = change < 0 ? "down" : "up";
					const itemSymbol = String(item.symbol || slot.symbol);
					const name = String(item.name || slot.name);
					const openTitle = `${t("openIndexChart").replace("{name}", name)} · ${itemSymbol}`;
					return `<button type="button" class="market-index-card ${tone}" data-ticker-symbol="${escapeHtml(itemSymbol)}" data-ticker-name="${escapeHtml(name)}" title="${escapeHtml(openTitle)}"><span class="market-index-name">${escapeHtml(name)}</span><span class="market-index-price ${tone}">${escapeHtml(formatTickerNumber(item.close))}</span><span class="market-index-symbol">${escapeHtml(itemSymbol)}</span><span class="market-index-change ${tone}">${change >= 0 ? "+" : ""}${escapeHtml(change.toFixed(2))}%</span></button>`;
				}).join("");
				return markup ? `<div class="market-index-grid">${markup}</div>` : "";
			}
			function marketIndexLoadingMarkup() {
				return `<div class="market-index-grid" aria-label="${escapeHtml(t("marketLoading"))}">${Array.from({ length: 8 }, () => `<div class="market-index-card loading" aria-hidden="true"><span class="market-index-skeleton name"></span><span class="market-index-skeleton price"></span><span class="market-index-skeleton symbol"></span><span class="market-index-skeleton change"></span></div>`).join("")}</div>`;
			}
			function marketIndexSourceFooter(workspaceData = null) {
				const source = workspaceData?.source;
				const workspaceSource = typeof source === "string" ? source : source?.name || source?.provider || "";
				const sourceNames = marketTickerItems.length ? marketTickerSource.split("+").filter(Boolean) : [];
				if (workspaceSource) sourceNames.push(workspaceSource);
				const labels = [...new Set(sourceNames.map((name) => {
					if (name === "cache") return viewLanguage === "zh" ? "缓存" : "Cached";
					return marketDataSourcePresentation(name).label;
				}))];
				if (!labels.length) return "";
				const markup = labels.map((label) => /^ftshare(?:-mcp)?$/i.test(label) ? `<a class="data-source-link" href="${escapeHtml(ftshareWebsiteUrl("market_footer"))}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>` : escapeHtml(label)).join(" + ");
				const updatedAt = typeof source === "object" ? source?.updated_at || source?.updatedAt || "" : "";
				return `<footer class="insight-source-footer"><span class="insight-source">${escapeHtml(t("source"))} ${markup}${updatedAt ? ` · ${escapeHtml(updatedAt)}` : ""}</span></footer>`;
			}
			function marketSegmentMarkup(kind, selected, availableValues = []) {
				const visible = (kind === "direction" ? [["industry", t("marketIndustry")], ["concept", t("marketConcept")]] : [["hot", t("marketRankHot")], ["surging", t("marketRankSurging")]]).filter(([value]) => !availableValues.length || availableValues.includes(value));
				if (visible.length < 2) return "";
				return `<div class="market-segmented" role="group">${visible.map(([value, label]) => `<button type="button" class="market-segment ${value === selected ? "active" : ""}" data-market-${kind}="${escapeHtml(value)}" aria-pressed="${String(value === selected)}">${escapeHtml(label)}</button>`).join("")}</div>`;
			}
			function marketLeaderboardMarkup(items) {
				const rows = Array.isArray(items) ? items.filter((item) => item?.title && item?.symbol).slice(0, 6) : [];
				if (!rows.length) return "";
				return `<div class="market-leaderboard">${rows.map((item, index) => {
					const change = String(item.change || "");
					const tone = intelligenceTone(item);
					const name = String(item.title || item.symbol);
					const symbol = String(item.symbol || "");
					const detail = String(item.detail || symbol).replace(/\s*[·•]\s*#\d+\b/g, "").trim() || symbol;
					return `<button type="button" class="market-leader" data-ticker-symbol="${escapeHtml(symbol)}" data-ticker-name="${escapeHtml(name)}"><span class="market-leader-rank ${index < 3 ? "top" : ""}">${index + 1}</span><span class="market-leader-name">${escapeHtml(name)}</span><span class="market-leader-price ${tone}">${escapeHtml(String(item.value || "--"))}</span><span class="market-leader-meta">${escapeHtml(detail)}</span><span class="market-leader-change ${tone}">${escapeHtml(change || "--")}</span></button>`;
				}).join("")}</div>`;
			}
			function dragonNetValue(item) {
				const value = Number(item?.five_seat_net_value);
				return Number.isFinite(value) ? value : null;
			}
			function dragonNetMarkup(items, direction) {
				const rows = (Array.isArray(items) ? items : []).filter((item) => direction === "buy" ? dragonNetValue(item) > 0 : dragonNetValue(item) < 0).sort((left, right) => direction === "buy" ? dragonNetValue(right) - dragonNetValue(left) : dragonNetValue(left) - dragonNetValue(right)).slice(0, 10);
				if (!rows.length) return {
					count: 0,
					markup: ""
				};
				return {
					count: rows.length,
					markup: `<div class="market-leaderboard dragon-leaderboard">${rows.map((item, index) => {
						const net = dragonNetValue(item);
						const tone = net < 0 ? "down" : net > 0 ? "up" : "";
						const name = String(item.title || item.symbol || "--");
						const symbol = String(item.symbol || "");
						const price = String(item.value || "--");
						const change = String(item.change || "--");
						const label = String(item.five_seat_label || "五席净额");
						return `<button type="button" class="market-leader" data-ticker-symbol="${escapeHtml(symbol)}" data-ticker-name="${escapeHtml(name)}"><span class="market-leader-rank ${index < 3 ? "top" : ""}">${index + 1}</span><span class="market-leader-name">${escapeHtml(name)}</span><span class="market-leader-price">${escapeHtml(price)}</span><span class="market-leader-meta">${escapeHtml(label)} · ${escapeHtml(change)}</span><span class="market-leader-change ${tone}">${net > 0 ? "+" : ""}${escapeHtml(String(item.five_seat_net || "--"))}</span></button>`;
					}).join("")}</div>`
				};
			}
			function marketDirectionMarkup(items) {
				const rows = Array.isArray(items) ? items.filter((item) => item?.title).slice(0, 6) : [];
				if (!rows.length) return "";
				return `<div class="market-leaderboard">${rows.map((item, index) => {
					const tone = intelligenceTone(item);
					const name = String(item.title || "--");
					const code = String(item.board_code || "");
					const kind = String(item.board_kind || "industry");
					const kindLabel = kind === "concept" ? t("marketConcept") : t("marketIndustry");
					const change = String(item.change || "");
					const content = `<span class="market-leader-rank ${index < 3 ? "top" : ""}">${index + 1}</span><span class="market-leader-name">${escapeHtml(name)}</span><span class="market-leader-price ${tone}">${escapeHtml(String(item.value || "--"))}</span><span class="market-leader-meta">${escapeHtml(kindLabel)}</span><span class="market-leader-change ${tone}">${escapeHtml(change || "--")}</span>`;
					return code ? `<button type="button" class="market-leader" data-market-board-code="${escapeHtml(code)}" data-market-board-name="${escapeHtml(name)}" data-market-board-kind="${escapeHtml(kind)}">${content}</button>` : `<div class="market-leader">${content}</div>`;
				}).join("")}</div>`;
			}
			const INDUSTRY_ETF_REFERENCES = [
				{
					terms: ["银行"],
					symbol: "512800.XSHG",
					name: "银行ETF",
					detail: "行业 ETF"
				},
				{
					terms: ["证券", "金融"],
					symbol: "512880.XSHG",
					name: "证券ETF",
					detail: "行业 ETF"
				},
				{
					terms: ["半导体", "芯片"],
					symbol: "512480.XSHG",
					name: "半导体ETF",
					detail: "行业 ETF"
				},
				{
					terms: ["医药", "医疗"],
					symbol: "512010.XSHG",
					name: "医药ETF",
					detail: "行业 ETF"
				},
				{
					terms: ["白酒", "食品饮料"],
					symbol: "512690.XSHG",
					name: "酒ETF",
					detail: "行业 ETF"
				},
				{
					terms: [
						"新能源",
						"电池",
						"汽车"
					],
					symbol: "515030.XSHG",
					name: "新能源车ETF",
					detail: "行业 ETF"
				}
			];
			function relatedEtfsForIndustry(industry) {
				const label = String(industry || "");
				const specific = INDUSTRY_ETF_REFERENCES.find((item) => item.terms.some((term) => label.includes(term)));
				const broad = [{
					symbol: "510300.XSHG",
					name: "沪深300ETF",
					detail: "市场参考"
				}, {
					symbol: "510050.XSHG",
					name: "上证50ETF",
					detail: "市场参考"
				}];
				return [...specific ? [specific] : [], ...broad];
			}
			function relatedEtfsMarkup(industry) {
				return `<div class="intelligence-link-grid">${relatedEtfsForIndustry(industry).map((item) => `<button class="intelligence-link" type="button" data-related-etf-symbol="${escapeHtml(item.symbol)}" data-related-etf-name="${escapeHtml(item.name)}"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.detail)}</span></button>`).join("")}</div>`;
			}
			function marketBoardsUnavailableMessage(data) {
				if (data?.unavailable_reason === "key_not_configured" && data?.ftshare_key_configured === false) return t("marketBoardsNoKey");
				if (["sectors", "concepts"].flatMap((section) => data?.sections?.[section]?.errors || []).some((error) => [
					"auth_required",
					"invalid_key",
					"capability_limited"
				].includes(error?.code))) return t("marketBoardsAccessLimited");
				return t("marketBoardsUnavailable");
			}
			function renderMarketWorkspace() {
				const panel = document.getElementById("marketWorkspacePanel");
				if (!panel) return;
				const pulseResult = marketPulseData || {};
				const pulse = pulseResult.market_pulse || {};
				const indexGroups = marketIndexGroupsMarkup(marketTickerItems);
				const hotSectors = Array.isArray(pulse.hot_sectors) ? pulse.hot_sectors : [];
				const hotConcepts = Array.isArray(pulse.hot_concepts) ? pulse.hot_concepts : [];
				const abnormalTrading = Array.isArray(pulse.abnormal_trading) ? pulse.abnormal_trading : [];
				const directionModes = ["industry", "concept"].filter((mode) => mode === "industry" ? hotSectors.length : hotConcepts.length);
				if (!directionModes.includes(marketDirectionMode)) marketDirectionMode = directionModes[0] || "industry";
				const directions = marketDirectionMarkup(marketDirectionMode === "concept" ? hotConcepts : hotSectors);
				const abnormal = marketLeaderboardMarkup(abnormalTrading);
				const noData = `<p class="intelligence-note market-section-empty">${escapeHtml(marketBoardsUnavailableMessage(pulseResult))}</p>`;
				panel.innerHTML = `<div class="intelligence-content"><section class="intelligence-section market-indices-section">${indexGroups || (marketTickerRefreshInFlight || !marketTickerInitialized ? marketIndexLoadingMarkup() : `<p class="intelligence-note">${escapeHtml(t("marketIndicesUnavailable"))}</p>`)}</section><section class="intelligence-section market-directions-section"><div class="intelligence-heading"><h3>${escapeHtml(t("marketDirections"))}</h3>${marketSegmentMarkup("direction", marketDirectionMode, directionModes)}</div>${directions || (marketPulseLoading ? `<div class="market-leaderboard loading" aria-label="${escapeHtml(t("marketLoading"))}">${Array.from({ length: 6 }, () => `<div class="market-leader loading"><span class="market-leader-rank"></span><span class="market-leader-name"></span><span class="market-leader-price"></span></div>`).join("")}</div>` : noData)}</section>` + (marketBoardDetailLoading ? `<section class="intelligence-section"><p class="intelligence-note">正在加载板块详情</p></section>` : marketBoardDetailMarkup(marketBoardDetail)) + (abnormal ? `<section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("marketAbnormalTrading"))}</h3><button type="button" class="market-open-all" data-market-open-dragon>查看全部</button></div>${abnormal}</section>` : marketPulseLoading ? `<section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("marketAbnormalTrading"))}</h3></div><div class="market-leaderboard loading" aria-label="正在加载龙虎榜">${Array.from({ length: 4 }, () => `<div class="market-leader loading"><span class="market-leader-rank"></span><span class="market-leader-name"></span><span class="market-leader-price"></span></div>`).join("")}</div></section>` : "") + `</div>${marketIndexSourceFooter(directions || abnormal ? pulseResult : null)}`;
			}
			function renderDragonWorkspace() {
				const panel = document.getElementById("dragonWorkspacePanel");
				if (!panel) return;
				const rows = Array.isArray(marketPulseData?.market_pulse?.abnormal_trading) ? marketPulseData.market_pulse.abnormal_trading : [];
				const netBuy = dragonNetMarkup(rows, "buy");
				const netSell = dragonNetMarkup(rows, "sell");
				const netRankings = netBuy.markup || netSell.markup;
				panel.innerHTML = rows.length ? `<div class="intelligence-content"><section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("marketAbnormalTrading"))}</h3></div>${netRankings ? `<div class="dragon-grid"><div><h4>五席净买入前${netBuy.count || 0}</h4>${netBuy.markup || `<p class="intelligence-note">暂无净买入数据</p>`}</div><div><h4>五席净卖出前${netSell.count || 0}</h4>${netSell.markup || `<p class="intelligence-note">暂无净卖出数据</p>`}</div></div>` : `<div><h4>龙虎榜标的</h4>${marketLeaderboardMarkup(rows)}</div>`}</section></div>${workspaceSourceFooter(marketPulseData)}` : `<div class="intelligence-content"><section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("marketAbnormalTrading"))}</h3></div><p class="intelligence-note">正在加载龙虎榜</p></section></div>`;
			}
			function renderSecurityIntelligence() {
				const panel = document.getElementById("sectorWorkspacePanel");
				if (!panel) return;
				if (securityIntelligenceLoading) {
					panel.innerHTML = insightEmptyMarkup(t("sectorLoading"));
					return;
				}
				const intelligenceResult = securityIntelligenceData || {};
				const intelligence = intelligenceResult.security_intelligence || {};
				if (!securityIntelligenceData) {
					panel.innerHTML = insightEmptyMarkup(t("intelligenceUnavailable"));
					return;
				}
				const sector = intelligence.sector || {};
				const industry = sector.industry && sector.industry !== "--" ? sector.industry : "";
				const sectorFlow = Array.isArray(sector.flow) ? sector.flow : [];
				const peers = Array.isArray(sector.peers) ? sector.peers : [];
				const currentIndustry = intelligenceRankMarkup(sectorFlow, { limit: 4 });
				const peerList = intelligenceItemsMarkup(peers.slice(0, 6));
				const stockFlow = intelligenceRankMarkup(intelligence.flows || [], { limit: 6 });
				const events = intelligenceItemsMarkup(intelligence.events || []);
				const noData = `<p class="intelligence-note">${escapeHtml(t("intelligenceUnavailable"))}</p>`;
				panel.innerHTML = `<div class="intelligence-content"><section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("currentIndustry"))}</h3></div><p class="intelligence-note">${escapeHtml(industry || t("intelligenceNotApplicable"))}</p>${currentIndustry || `<p class="intelligence-note">${escapeHtml(t("industryFlowUnavailable"))}</p>`}</section>` + (peerList ? `<section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("peerStocks"))}</h3></div>${peerList}</section>` : "") + `<section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("relatedEtfs"))}</h3></div>${relatedEtfsMarkup(industry)}</section><section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("stockCapital"))}</h3></div>${stockFlow || noData}</section>` + (events ? `<section class="intelligence-section"><div class="intelligence-heading"><h3>${escapeHtml(t("tradingEvents"))}</h3></div>${events}</section>` : "") + `</div>${workspaceSourceFooter(intelligenceResult)}`;
			}
			function renderSecurityWorkspace() {
				const data = currentSecurityWorkspace();
				syncSecurityNavigation(data);
				renderMarketTicker();
				renderMarketWorkspace();
				renderDragonWorkspace();
				const newsPanel = document.getElementById("newsWorkspacePanel");
				const companyPanel = document.getElementById("companyWorkspacePanel");
				if (!newsPanel || !companyPanel) return;
				newsPanel.setAttribute("aria-busy", String(securityWorkspaceLoading));
				companyPanel.setAttribute("aria-busy", String(securityWorkspaceLoading));
				renderSecurityIntelligence();
				const sourceFooter = workspaceSourceFooter(data);
				if (!data) {
					newsPanel.innerHTML = securityWorkspaceLoading ? insightEmptyMarkup(t("workspaceReloading"), t("workspaceReloadingHint"), workspaceReloadButton("news")) : workspaceSectionNotice({ sections: { news: { state: "error" } } }, "news");
					companyPanel.innerHTML = securityWorkspaceLoading ? workspaceRefreshBar("company") : workspaceRefreshBar("company") + workspaceSectionNotice({ sections: { overview: { state: "error" } } }, "overview");
					return;
				}
				const news = Array.isArray(data.news) ? data.news : [];
				const newsMarkup = news.map((item) => {
					const url = /^https:\/\//i.test(String(item.source_url || "")) ? String(item.source_url) : "";
					const title = escapeHtml(item.title || "--");
					const titleMarkup = url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${title}</a>` : title;
					return `<article class="news-item"><div class="news-item-title"><span class="news-kind">${escapeHtml(item.kind || "资讯")}</span>${titleMarkup}</div><time class="news-meta">${escapeHtml(item.time || "--")}</time><div class="news-item-summary">${escapeHtml(item.summary || "")}</div></article>`;
				}).join("");
				newsPanel.innerHTML = `<div class="news-list">${((securityWorkspaceLoading ? news.length ? workspaceRefreshBar("news") : insightEmptyMarkup(t("workspaceReloading"), t("workspaceReloadingHint"), workspaceReloadButton("news")) : workspaceSectionNotice(data, "news")) || workspaceRefreshBar("news")) + (newsMarkup || (data.sections?.news ? "" : insightEmptyMarkup(t("newsEmpty"))))}</div>${workspaceSourceFooter(data, "news")}`;
				companyPanel.innerHTML = `${workspaceRefreshBar("company")}${companyWorkspaceMarkup(data)}${sourceFooter}`;
			}
			function workspaceHasContent(data) {
				if (!data || typeof data !== "object") return false;
				return Boolean(Array.isArray(data.news) && data.news.length || data?.overview?.description && data.overview.description !== "--" || data?.overview?.listing_date && data.overview.listing_date !== "--" || Array.isArray(data?.overview?.metrics) && data.overview.metrics.length || Array.isArray(data?.overview?.details) && data.overview.details.length || Array.isArray(data?.financials?.rows) && data.financials.rows.length || Array.isArray(data?.holders?.items) && data.holders.items.length);
			}
			function workspaceHasRateLimit(data) {
				return [
					"news",
					"overview",
					"financials",
					"holders"
				].some((section) => workspaceSectionIsRateLimited(data, section));
			}
			function mergeSecurityWorkspace(previous, incoming) {
				if (!previous || previous.symbol !== incoming.symbol) return incoming;
				const next = {
					...incoming,
					source: incoming.source || previous.source,
					sections: { ...incoming.sections }
				};
				for (const section of [
					"news",
					"overview",
					"financials",
					"holders"
				]) {
					const status = incoming.sections?.[section];
					if (status?.state !== "error" || !workspaceHasContent({ [section]: previous[section] })) continue;
					next[section] = previous[section];
					next.sections[section] = {
						...status,
						state: "partial",
						retained: true,
						retained_at: previous.sections?.[section]?.retained_at || previous.source?.updated_at || ""
					};
				}
				return next;
			}
			function securityWorkspaceFailure(symbol, error) {
				const message = String(error?.message || "");
				const code = error?.code || (error?.name === "AbortError" || /timeout|timed out/i.test(message) ? "backend_timeout" : /fetch|network|connection/i.test(message) ? "backend_unreachable" : "workspace_request_failed");
				return {
					symbol,
					sections: Object.fromEntries([
						"news",
						"overview",
						"financials",
						"holders"
					].map((section) => [section, {
						state: "error",
						errors: [{ code }]
					}]))
				};
			}
			async function retrySecurityWorkspace() {
				if (!currentSymbol || securityWorkspaceLoading) return;
				clearSecurityWorkspaceRetry(currentSymbol);
				await loadSecurityWorkspace(currentSymbol, currentName, true);
			}
			function clearSecurityWorkspaceRetry(symbol) {
				const key = String(symbol || "").toUpperCase();
				const timer = workspaceRetryTimers.get(key);
				if (timer) window.clearTimeout(timer);
				workspaceRetryTimers.delete(key);
				workspaceRetryAttempts.delete(key);
			}
			function scheduleSecurityWorkspaceRetry(symbol, name, data) {
				const key = String(symbol || "").toUpperCase();
				if (!key || !workspaceHasRateLimit(data) || workspaceRetryTimers.has(key)) return;
				const attempts = Number(workspaceRetryAttempts.get(key) || 0);
				if (attempts >= WORKSPACE_RATE_LIMIT_MAX_RETRIES) return;
				workspaceRetryAttempts.set(key, attempts + 1);
				const timer = window.setTimeout(() => {
					workspaceRetryTimers.delete(key);
					loadSecurityWorkspace(symbol, name, true, { background: true }).catch(() => {});
				}, WORKSPACE_RATE_LIMIT_RETRY_MS);
				workspaceRetryTimers.set(key, timer);
			}
			async function loadSecurityWorkspace(symbol, name, refresh = false, { background = false } = {}) {
				const tabId = String(symbol || "");
				if (refresh) {
					prefetchedWorkspaces.delete(tabId.toUpperCase());
					workspacePrefetchTasks.delete(tabId.toUpperCase());
				}
				const warmedWorkspace = refresh ? null : freshPrefetchedWorkspace(tabId);
				if (warmedWorkspace) {
					const tab = workspaceTabForSymbol(tabId);
					if (tab) {
						tab.workspace = warmedWorkspace;
						tab.workspaceLoading = false;
					}
					if (currentSymbol === symbol) {
						securityWorkspaceData = warmedWorkspace;
						securityWorkspaceLoading = false;
						renderSecurityWorkspace();
						reportSize();
					}
					return;
				}
				const requestId = ++securityWorkspaceRequestId;
				securityWorkspaceRequestTokens.set(tabId, requestId);
				const tab = workspaceTabForSymbol(tabId);
				const previous = tab?.workspace || (currentSymbol === symbol ? securityWorkspaceData : null);
				if (tab) {
					tab.workspace = previous || null;
					tab.workspaceLoading = true;
				}
				if (currentSymbol === symbol) {
					securityWorkspaceData = previous || null;
					securityWorkspaceLoading = true;
					renderSecurityWorkspace();
					if (!background) showActivityNotice(t("workspaceLoading"));
				}
				try {
					const pending = refresh ? null : workspacePrefetchTasks.get(tabId.toUpperCase());
					const warmed = pending ? await pending : null;
					const result = warmed ? { structuredContent: {
						ok: true,
						security_workspace: warmed
					} } : await callMarketTool("fetch_security_workspace", {
						symbol,
						name,
						refresh
					}, 1, { timeoutMs: 45e3 });
					const structured = result?.structuredContent || result || {};
					if (securityWorkspaceRequestTokens.get(tabId) !== requestId) return;
					const target = workspaceTabForSymbol(tabId);
					const data = !result?.isError && structured.ok ? structured.security_workspace : null;
					if (!data || typeof data !== "object") throw new Error("workspace response missing");
					const next = mergeSecurityWorkspace(previous, data);
					if (target) target.workspace = next;
					if (currentSymbol === symbol) securityWorkspaceData = next;
					if (data && workspaceHasRateLimit(data)) scheduleSecurityWorkspaceRetry(symbol, name, data);
					else if (data) clearSecurityWorkspaceRetry(symbol);
				} catch (error) {
					console.warn("security workspace", error);
					if (securityWorkspaceRequestTokens.get(tabId) !== requestId) return;
					const next = mergeSecurityWorkspace(previous, securityWorkspaceFailure(symbol, error));
					const target = workspaceTabForSymbol(tabId);
					if (target) target.workspace = next;
					if (currentSymbol === symbol) securityWorkspaceData = next;
				} finally {
					if (securityWorkspaceRequestTokens.get(tabId) === requestId) {
						const target = workspaceTabForSymbol(tabId);
						if (target) target.workspaceLoading = false;
						if (currentSymbol === symbol) securityWorkspaceLoading = false;
					}
					if (currentSymbol === symbol && securityWorkspaceRequestTokens.get(tabId) === requestId) {
						renderSecurityWorkspace();
						reportSize();
						const newsPage = typeof activeSecurityTab !== "undefined" && activeSecurityTab === "news";
						const companyPage = typeof activeSecurityTab !== "undefined" && activeSecurityTab === "company";
						const newsStatus = securityWorkspaceData?.sections?.news?.state;
						const newsFailed = newsPage && ["error", "partial"].includes(newsStatus);
						const companyFailed = companyPage && [
							"overview",
							"financials",
							"holders"
						].some((section) => ["error", "partial"].includes(securityWorkspaceData?.sections?.[section]?.state));
						const hasContent = newsPage ? Boolean(securityWorkspaceData?.news?.length) : companyPage ? workspaceHasContent({
							overview: securityWorkspaceData?.overview,
							financials: securityWorkspaceData?.financials,
							holders: securityWorkspaceData?.holders
						}) : workspaceHasContent(securityWorkspaceData);
						const failed = newsFailed || companyFailed;
						finishActivityNotice(failed ? t(hasContent ? "workspacePartial" : "workspaceLoadFailed") : hasContent ? t(newsPage ? "workspaceNewsUpdated" : companyPage ? "workspaceCompanyUpdated" : "workspaceReady") : t(newsPage && newsStatus === "empty" ? "newsEmpty" : "workspaceUnavailable"), failed || !hasContent);
					}
				}
			}
			async function loadMarketPulse(refresh = false) {
				if (marketPulseLoading) return;
				const requestId = ++marketPulseRequestId;
				marketPulseLoading = true;
				marketPulsePendingSections = /* @__PURE__ */ new Set([
					"breadth",
					"flows",
					"sectors",
					"concepts",
					"rankings",
					"events"
				]);
				renderMarketWorkspace();
				const mergePulse = (current, incoming) => {
					if (!current) return incoming;
					const currentPulse = current.market_pulse || {};
					const nextPulse = incoming.market_pulse || {};
					return {
						...current,
						...incoming,
						market_pulse: {
							...currentPulse,
							...nextPulse,
							hot_sectors: nextPulse.hot_sectors?.length ? nextPulse.hot_sectors : currentPulse.hot_sectors,
							hot_concepts: nextPulse.hot_concepts?.length ? nextPulse.hot_concepts : currentPulse.hot_concepts,
							abnormal_trading: nextPulse.abnormal_trading?.length ? nextPulse.abnormal_trading : currentPulse.abnormal_trading,
							rankings: {
								...currentPulse.rankings || {},
								...nextPulse.rankings || {}
							}
						},
						sections: {
							...current.sections || {},
							...incoming.sections || {}
						}
					};
				};
				const loadSection = async (sections) => {
					try {
						const result = await callMarketTool("fetch_market_pulse", {
							refresh,
							sections
						});
						if (requestId !== marketPulseRequestId) return null;
						const structured = result?.structuredContent || result || null;
						if (!result?.isError && structured?.ok) {
							marketPulseData = mergePulse(marketPulseData, structured);
							return structured;
						}
					} catch (error) {
						console.warn("market pulse", error);
					} finally {
						(sections || []).forEach((section) => marketPulsePendingSections.delete(section));
						if (requestId === marketPulseRequestId) {
							renderMarketWorkspace();
							reportSize();
						}
					}
					return null;
				};
				try {
					const boardResult = await loadSection(["sectors", "concepts"]);
					if (requestId !== marketPulseRequestId) return;
					const boardErrors = ["sectors", "concepts"].flatMap((name) => boardResult?.sections?.[name]?.errors || []);
					const unavailableAccount = boardResult?.source?.status === "unavailable" || boardErrors.some((entry) => [
						"auth_required",
						"invalid_key",
						"capability_limited",
						"insufficient_quota",
						"rate_limited"
					].includes(entry?.code));
					if (!boardResult || unavailableAccount) return;
					await loadSection(["breadth", "flows"]);
					if (requestId !== marketPulseRequestId) return;
					await loadSection(["rankings"]);
					if (requestId !== marketPulseRequestId) return;
					await loadSection(["events"]);
				} finally {
					if (requestId !== marketPulseRequestId) return;
					marketPulseLoading = false;
					renderMarketWorkspace();
					reportSize();
				}
			}
			async function loadMarketBoardDetail(name, boardCode, kind) {
				if (!name || !boardCode || marketBoardDetailLoading) return;
				const requestId = ++marketBoardDetailRequestId;
				marketBoardDetailLoading = true;
				renderMarketWorkspace();
				try {
					const result = await callMarketTool("fetch_market_board_detail", {
						name,
						board_code: boardCode,
						kind
					});
					if (requestId !== marketBoardDetailRequestId) return;
					const structured = result?.structuredContent || result || null;
					marketBoardDetail = !result?.isError && structured?.ok ? structured : null;
				} catch (error) {
					console.warn("market board detail", error);
				} finally {
					if (requestId !== marketBoardDetailRequestId) return;
					marketBoardDetailLoading = false;
					renderMarketWorkspace();
					reportSize();
				}
			}
			async function loadSecurityIntelligence(symbol, name, refresh = false) {
				const tabId = String(symbol || "");
				if (!tabId || securityIntelligenceLoading) return;
				const requestId = ++securityIntelligenceRequestId;
				securityIntelligenceLoading = true;
				const tab = workspaceTabForSymbol(tabId);
				if (tab) tab.intelligenceLoading = true;
				if (currentSymbol === symbol) renderSecurityIntelligence();
				try {
					const securityResult = await callMarketTool("fetch_security_intelligence", {
						symbol,
						name,
						refresh
					});
					if (requestId !== securityIntelligenceRequestId) return;
					const intelligence = securityResult?.structuredContent || securityResult || null;
					securityIntelligenceData = intelligence?.ok ? intelligence : null;
					if (tab) tab.intelligence = securityIntelligenceData;
				} catch (error) {
					console.warn("security intelligence", error);
				} finally {
					if (requestId !== securityIntelligenceRequestId) return;
					securityIntelligenceLoading = false;
					if (tab) tab.intelligenceLoading = false;
					if (currentSymbol === symbol) {
						renderSecurityIntelligence();
						reportSize();
					}
				}
			}
			function setSecurityTab(tab) {
				if (!(/* @__PURE__ */ new Set([
					"market",
					"dragon",
					"chart",
					"sector",
					"news",
					"company"
				])).has(tab)) return;
				activeSecurityTab = tab;
				const workspaceTab = workspaceTabForSymbol();
				if (workspaceTab) {
					workspaceTab.securityTab = tab;
					workspaceTab.companyTab = activeCompanyTab;
				}
				const panels = {
					market: "marketWorkspacePanel",
					dragon: "dragonWorkspacePanel",
					chart: "chartWorkspacePanel",
					sector: "sectorWorkspacePanel",
					news: "newsWorkspacePanel",
					company: "companyWorkspacePanel"
				};
				const selectedPanel = panels[tab];
				new Set(Object.values(panels)).forEach((id) => {
					const panel = document.getElementById(id);
					if (!panel) return;
					panel.hidden = id !== selectedPanel;
					if (id === selectedPanel) panel.setAttribute("aria-labelledby", `securityTab${tab[0].toUpperCase()}${tab.slice(1)}`);
				});
				renderSecurityWorkspace();
				if (tab === "market" && !marketTickerItems.length && !marketTickerRefreshInFlight) loadMarketTicker().catch(console.warn);
				if (tab === "market" && !marketPulseData && !marketPulseLoading) scheduleMarketPulseLoad();
				else if (tab === "dragon" && !marketPulseData && !marketPulseLoading) loadMarketPulse().catch(console.warn);
				if (tab === "sector" && currentSymbol && !securityIntelligenceData && !securityIntelligenceLoading) loadSecurityIntelligence(currentSymbol, currentName).catch(console.warn);
				if (tab === "chart") window.requestAnimationFrame(() => {
					scheduleChartResize();
					refreshPercentAxis();
					reportSize();
				});
				else reportSize();
			}
			function scheduleMarketPulseLoad() {
				if (marketPulseData || marketPulseLoading || marketPulseStartTimer) return;
				const delay = marketTickerItems.length ? 0 : MARKET_FOREGROUND_GRACE_MS;
				marketPulseStartTimer = window.setTimeout(() => {
					marketPulseStartTimer = null;
					if (!marketPulseData && !marketPulseLoading) loadMarketPulse().catch(console.warn);
				}, delay);
			}
			function colorFor(name) {
				const semantic = chartColors().semantic;
				return semantic[name] || semantic.info;
			}
			function nearestCandle(tSec) {
				if (!currentCandles.length) return null;
				let best = currentCandles[0], bestDt = Math.abs(Number(best.time) - tSec);
				for (const c of currentCandles) {
					const dt = Math.abs(Number(c.time) - tSec);
					if (dt < bestDt) {
						best = c;
						bestDt = dt;
					}
				}
				return best;
			}
			function candleIndex(candle) {
				if (!candle) return -1;
				return currentCandles.findIndex((row) => Number(row.time) === Number(candle.time));
			}
			function snapshotCandle(candle) {
				if (!candle) return null;
				const index = candleIndex(candle);
				const snapshot = {
					index,
					time: Number(candle.time),
					open: Number(candle.open),
					high: Number(candle.high),
					low: Number(candle.low),
					close: Number(candle.close),
					volume: Number(candle.volume || 0)
				};
				const previous = index > 0 ? currentCandles[index - 1] : null;
				const previousClose = Number(previous?.close);
				if (Number.isFinite(previousClose) && previousClose > 0) snapshot.prev_close = previousClose;
				const turnover = Number(candle.turnover ?? candle.amount);
				if (Number.isFinite(turnover) && turnover >= 0) snapshot.turnover = turnover;
				const openTime = Number(candle.open_time);
				if (Number.isFinite(openTime) && openTime > 0 && openTime <= snapshot.time) snapshot.open_time = openTime;
				if (candle.session) snapshot.session = String(candle.session);
				return snapshot;
			}
			function selectionBannerMarkup(selection) {
				if (!selection) return "";
				const intervalLabel = sourceCandleInterval === "minute" ? t("intraday") : t(currentInterval || "day");
				const name = currentName || currentSymbol || "K 线";
				const header = `<div class="selection-banner-header"><span class="selection-banner-title">${escapeHtml(name)}</span><span class="selection-banner-state">${escapeHtml(intervalLabel)}</span></div>`;
				if (selection.kind === "candle") {
					const c = selection.candle;
					const previousClose = Number(c.prev_close);
					const hasPreviousClose = Number.isFinite(previousClose) && previousClose > 0;
					const toneFor = (value) => !hasPreviousClose ? "" : Number(value) > previousClose ? "up" : Number(value) < previousClose ? "down" : "";
					const changePct = hasPreviousClose ? (Number(c.close) / previousClose - 1) * 100 : NaN;
					const signedChange = Number.isFinite(changePct) ? `${changePct >= 0 ? "+" : ""}${fmt(changePct, 2)}%` : "--";
					const turnover = Number(c.turnover);
					const turnoverText = !Number.isFinite(turnover) ? "--" : turnover >= 1e8 ? `${(turnover / 1e8).toFixed(2)}亿` : `${Math.round(turnover / 1e4).toLocaleString()}万`;
					const item = (label, value, tone = "") => `<div class="selection-candle-value"><dt>${label}</dt><dd${tone ? ` class="${tone}"` : ""}>${escapeHtml(value)}</dd></div>`;
					return header + `<dl class="selection-candle-values">${[
						item("时间", fmtCandleTimestamp(c)),
						item("开盘", fmt(c.open, 3), toneFor(c.open)),
						item("收盘", fmt(c.close, 3), toneFor(c.close)),
						item("最高", fmt(c.high, 3), toneFor(c.high)),
						item("最低", fmt(c.low, 3), toneFor(c.low)),
						item("涨幅", signedChange, changePct > 0 ? "up" : changePct < 0 ? "down" : ""),
						item("成交量", fmtVolumeWan(c.volume)),
						item("成交额", turnoverText)
					].join("")}</dl>`;
				}
				if (selection.kind === "range") {
					const r = selection.range;
					return `<div class="selection-range-copy"><strong>${escapeHtml(name)}</strong><span> · ${escapeHtml(`${fmtCandleTimestamp(r.start_time)} → ${fmtCandleTimestamp(r.end_time)} · ${r.bars} 根 K 线`)}</span></div>`;
				}
				if (selection.kind === "marker") {
					const m = selection.marker;
					return header + `<div class="selection-banner-summary">${escapeHtml(`分析标记「${m.text || m.label || "标记"}」 · ${fmtCandleTimestamp(m.time)}`)}</div>`;
				}
				return header;
			}
			function updateSelectionBanner(selection) {
				const text = document.getElementById("rangeText");
				const rangeButton = document.getElementById("rangeAnalyzeBtn");
				const banner = document.getElementById("rangeBanner");
				if (!selection) {
					banner?.removeAttribute("data-selection-kind");
					setRangeBannerVisible(false);
					return;
				}
				text.innerHTML = selectionBannerMarkup(selection);
				banner?.setAttribute("data-selection-kind", selection.kind || "");
				rangeButton.style.display = selection.kind === "range" ? "inline-block" : "none";
				setRangeBannerVisible(true);
			}
			function publishSelection(selection) {
				hideRangeStatsCard();
				currentSelection = selection;
				window.__DSH_KLINE_REPORT_CONTEXT__?.();
				updateSelectionBanner(selection);
			}
			function clearSelectionContext() {
				currentSelection = null;
				window.__DSH_KLINE_REPORT_CONTEXT__?.();
			}
			function candleSelection(candle) {
				const snap = snapshotCandle(candle);
				return {
					kind: "candle",
					selection_id: `${currentSymbol || "chart"}:${currentInterval || "day"}:candle:${snap.time}`,
					symbol: currentSymbol,
					name: currentName,
					interval: currentInterval,
					candle: snap
				};
			}
			function rangeSelection(start, end) {
				const a = snapshotCandle(start), b = snapshotCandle(end);
				return {
					kind: "range",
					selection_id: `${currentSymbol || "chart"}:${currentInterval || "day"}:range:${a.time}-${b.time}`,
					symbol: currentSymbol,
					name: currentName,
					interval: currentInterval,
					range: {
						start_index: a.index,
						end_index: b.index,
						start_time: a.time,
						end_time: b.time,
						bars: Math.abs(b.index - a.index) + 1
					},
					start_candle: a,
					end_candle: b
				};
			}
			function markerSelection(command) {
				const time = Number(command.time || command.from?.time);
				const anchor = nearestCandle(time);
				const marker = {
					id: String(command.id || "marker"),
					type: String(command.type || "TEXT_MARKER"),
					text: String(command.text || command.label || "分析标记"),
					label: String(command.label || command.text || ""),
					color: String(command.color || "info"),
					time,
					price: command.price == null ? null : Number(command.price)
				};
				if (command.from && command.to) {
					marker.from = {
						time: Number(command.from.time),
						price: Number(command.from.price)
					};
					marker.to = {
						time: Number(command.to.time),
						price: Number(command.to.price)
					};
				}
				return {
					kind: "marker",
					selection_id: `${currentSymbol || "chart"}:${currentInterval || "day"}:marker:${marker.id}`,
					symbol: currentSymbol,
					name: currentName,
					interval: currentInterval,
					marker,
					candle: snapshotCandle(anchor)
				};
			}
			/** seconds → ms; if value already looks like ms (≥1e10), leave as-is (no double *1000). */
			function secOrMsToMs(t) {
				const n = Number(t);
				if (!Number.isFinite(n) || n <= 0) return NaN;
				return n < 1e10 ? n * 1e3 : n;
			}
			function toKlineData(rows) {
				return (Array.isArray(rows) ? rows : []).map((d) => ({
					timestamp: secOrMsToMs(d.time),
					open: Number(d.open),
					high: Number(d.high),
					low: Number(d.low),
					close: Number(d.close),
					volume: Number(d.volume || 0)
				})).filter((d) => [
					d.timestamp,
					d.open,
					d.high,
					d.low,
					d.close
				].every(Number.isFinite));
			}
			/** Convert SET_INDICATOR_SERIES data maps: keys are seconds → ms for klinecharts lookup. */
			function seriesKeysToMs(map) {
				const out = {};
				if (!map || typeof map !== "object") return out;
				for (const [k, v] of Object.entries(map)) {
					const t = secOrMsToMs(k);
					if (!Number.isFinite(t)) continue;
					const n = Number(v);
					if (Number.isFinite(n)) out[t] = n;
				}
				return out;
			}
			function activeIndicators() {
				const inds = [];
				if (maVisible) inds.push("ma");
				if (emaVisible) inds.push("ema");
				if (vwapVisible) inds.push("vwap");
				if (volVisible) inds.push("vol");
				if (macdVisible) inds.push("macd");
				if (kdjVisible) inds.push("kdj");
				if (bollVisible) inds.push("boll");
				if (rsiVisible) inds.push("rsi");
				if (atrVisible) inds.push("atr");
				return inds.filter((name) => !indicatorPaneOrder.includes(name)).concat(indicatorPaneOrder.filter((name) => inds.includes(name)));
			}
			function syncIndicatorConfigControls() {
				const fields = {
					maPeriodsInput: indicatorConfig.maPeriods.join(","),
					emaPeriodInput: indicatorConfig.emaPeriod,
					volumeMaInput: indicatorConfig.volumeMa,
					bollPeriodInput: indicatorConfig.bollPeriod,
					bollStdInput: indicatorConfig.bollStd,
					rsiPeriodInput: indicatorConfig.rsiPeriod,
					atrPeriodInput: indicatorConfig.atrPeriod
				};
				for (const [id, value] of Object.entries(fields)) {
					const field = document.getElementById(id);
					if (field && document.activeElement !== field) field.value = String(value);
				}
			}
			function syncToggleButtons() {
				const states = {
					ma: maVisible,
					ema: emaVisible,
					vwap: vwapVisible,
					vol: volVisible,
					macd: macdVisible,
					kdj: kdjVisible,
					boll: bollVisible,
					rsi: rsiVisible,
					atr: atrVisible
				};
				for (const [name, visible] of Object.entries(states)) {
					document.getElementById(`${name}Btn`)?.classList.toggle("active", visible);
					const checkbox = document.getElementById(`ind${name[0].toUpperCase()}${name.slice(1)}`);
					if (checkbox) checkbox.checked = visible;
				}
				const menuButton = document.getElementById("indicatorMenuBtn");
				if (menuButton) menuButton.textContent = `${t("indicators")}${activeIndicators().length ? ` (${activeIndicators().length})` : ""}`;
				syncIndicatorConfigControls();
			}
			function indicatorPaneTop(name) {
				const chartWrap = document.querySelector(".chart-wrap");
				if (!chartWrap) return null;
				const rendered = renderedIndicatorPaneRects().get(name);
				if (rendered) return {
					top: chartWrap.offsetTop + rendered.top - chartWrap.getBoundingClientRect().top,
					height: rendered.height
				};
				const panes = indicatorPaneOrder.map((paneName) => [
					paneName,
					activeIndicators().includes(paneName),
					PANE_HEIGHTS[paneName]
				]);
				let top = chartWrap.offsetTop + chartBaseHeight();
				for (const [paneName, visible, height] of panes) {
					if (!visible) continue;
					if (paneName === name) return {
						top,
						height
					};
					top += height;
				}
				return null;
			}
			function visibleIndicatorPanes() {
				const visible = new Set(activeIndicators());
				return indicatorPaneOrder.filter((name) => visible.has(name));
			}
			function renderedIndicatorPaneRects() {
				document.getElementById("klineChart");
				const panes = visibleIndicatorPanes();
				const rendered = renderedPaneElements();
				if (rendered.length < panes.length + 1) return /* @__PURE__ */ new Map();
				return new Map(panes.map((name, index) => [name, rendered[index + 1].getBoundingClientRect()]));
			}
			function renderedPaneElements() {
				const chart = document.getElementById("klineChart");
				return Array.from(chart?.firstElementChild?.children || []).filter((element) => element.getBoundingClientRect().height >= 32);
			}
			function syncCollapsedIndicatorPanes() {
				const rendered = renderedPaneElements();
				visibleIndicatorPanes().forEach((name, index) => {
					const pane = rendered[index + 1];
					if (!pane) return;
					pane.classList.toggle("collapsed-indicator-pane", collapsedIndicatorPanes.has(name));
					pane.dataset.paneCaption = {
						vol: "VOL",
						macd: "MACD",
						kdj: "KDJ",
						rsi: "RSI",
						atr: "ATR"
					}[name] || name;
				});
			}
			function positionPaneHoverControls() {
				syncCollapsedIndicatorPanes();
				const controls = document.getElementById("paneHoverControls");
				if (!controls || !hoveredIndicatorPane || !visibleIndicatorPanes().includes(hoveredIndicatorPane)) {
					if (controls) controls.hidden = true;
					return;
				}
				const panes = visibleIndicatorPanes();
				const rect = renderedIndicatorPaneRects().get(hoveredIndicatorPane);
				if (!rect) {
					controls.hidden = true;
					return;
				}
				controls.style.top = `${rect.top - document.querySelector(".chart-wrap").getBoundingClientRect().top + 5}px`;
				controls.dataset.paneName = {
					vol: "VOL",
					macd: "MACD",
					kdj: "KDJ",
					rsi: "RSI",
					atr: "ATR"
				}[hoveredIndicatorPane] || hoveredIndicatorPane;
				controls.hidden = false;
				const down = controls.querySelector("[data-pane-action=\"down\"]");
				down.disabled = panes.at(-1) === hoveredIndicatorPane;
				down.dataset.tooltip = viewLanguage === "zh" ? "下移副图" : "Move pane down";
				const collapse = controls.querySelector("[data-pane-action=\"collapse\"]");
				collapse.textContent = collapsedIndicatorPanes.has(hoveredIndicatorPane) ? "⌄" : "⌃";
				const collapseLabel = collapsedIndicatorPanes.has(hoveredIndicatorPane) ? viewLanguage === "zh" ? "展开副图" : "Expand pane" : viewLanguage === "zh" ? "收起副图" : "Collapse pane";
				collapse.title = collapseLabel;
				collapse.setAttribute("aria-label", collapseLabel);
				collapse.dataset.tooltip = collapseLabel;
				const maximize = controls.querySelector("[data-pane-action=\"maximize\"]");
				const maximizeLabel = maximizedIndicatorPanes.has(hoveredIndicatorPane) ? viewLanguage === "zh" ? "还原副图" : "Restore pane" : viewLanguage === "zh" ? "放大副图" : "Maximize pane";
				maximize.title = maximizeLabel;
				maximize.setAttribute("aria-label", maximizeLabel);
				maximize.dataset.tooltip = maximizeLabel;
			}
			function updateIndicatorPane(action) {
				const name = hoveredIndicatorPane;
				if (!name || !visibleIndicatorPanes().includes(name)) return;
				if (action === "down") {
					const panes = visibleIndicatorPanes();
					const next = panes[panes.indexOf(name) + 1];
					if (!next) return;
					const a = indicatorPaneOrder.indexOf(name), b = indicatorPaneOrder.indexOf(next);
					[indicatorPaneOrder[a], indicatorPaneOrder[b]] = [indicatorPaneOrder[b], indicatorPaneOrder[a]];
				} else if (action === "collapse" || action === "maximize") {
					if (paneBaseHeightLock === null && canvasBaseHeightOverride === null) {
						const chart = document.getElementById("klineChart");
						paneBaseHeightLock = (Number.parseFloat(chart?.style.height) || chartBaseHeight()) - visibleIndicatorPanes().reduce((sum, paneName) => sum + PANE_HEIGHTS[paneName], 0);
					}
					if (action === "collapse") {
						const shouldCollapse = !collapsedIndicatorPanes.has(name);
						maximizedIndicatorPanes.delete(name);
						collapsedIndicatorPanes.delete(name);
						if (shouldCollapse) collapsedIndicatorPanes.add(name);
					} else {
						const shouldMaximize = !maximizedIndicatorPanes.has(name);
						collapsedIndicatorPanes.delete(name);
						maximizedIndicatorPanes.delete(name);
						if (shouldMaximize) maximizedIndicatorPanes.add(name);
					}
					PANE_HEIGHTS[name] = collapsedIndicatorPanes.has(name) ? 42 : maximizedIndicatorPanes.has(name) ? Math.max(280, Math.min(420, chartBaseHeight() * .8)) : DEFAULT_PANE_HEIGHTS[name];
					if (![...collapsedIndicatorPanes, ...maximizedIndicatorPanes].length) paneBaseHeightLock = null;
					applyPaneLayouts();
					recalcChartHeight();
				} else return;
				indicatorStateVersion++;
				positionPaneHoverControls();
				redrawWithIndicators().then(() => {
					applyPaneLayouts();
					recalcChartHeight();
					positionPaneHoverControls();
				}).catch(console.warn);
			}
			function focusIndicatorPane(name) {
				const pane = indicatorPaneTop(name);
				const scrollEl = document.getElementById("viewScroll");
				if (!pane || !scrollEl) return;
				scrollEl.scrollTo({
					top: Math.max(0, pane.top - 10),
					behavior: "smooth"
				});
				setChartStatus(`${name.toUpperCase()} 已显示`);
				window.setTimeout(() => setChartStatus(""), 900);
			}
			function syncIndicatorConfigFromInputs() {
				const periods = String(document.getElementById("maPeriodsInput")?.value || "").split(",").map((value) => Number.parseInt(value.trim(), 10)).filter((value) => Number.isInteger(value) && value >= 2 && value <= 200);
				if (periods.length) indicatorConfig.maPeriods = [...new Set(periods)].slice(0, 6).sort((a, b) => a - b);
				const positive = (id, fallback, max = 200) => {
					const value = Number(document.getElementById(id)?.value);
					return Number.isFinite(value) ? Math.min(max, Math.max(2, value)) : fallback;
				};
				indicatorConfig.emaPeriod = Math.round(positive("emaPeriodInput", indicatorConfig.emaPeriod));
				indicatorConfig.volumeMa = Math.round(positive("volumeMaInput", indicatorConfig.volumeMa));
				indicatorConfig.bollPeriod = Math.round(positive("bollPeriodInput", indicatorConfig.bollPeriod));
				indicatorConfig.bollStd = Math.min(5, Math.max(.5, Number(document.getElementById("bollStdInput")?.value) || indicatorConfig.bollStd));
				indicatorConfig.rsiPeriod = Math.round(positive("rsiPeriodInput", indicatorConfig.rsiPeriod));
				indicatorConfig.atrPeriod = Math.round(positive("atrPeriodInput", indicatorConfig.atrPeriod));
				maVisible = Boolean(document.getElementById("indMa")?.checked);
				emaVisible = Boolean(document.getElementById("indEma")?.checked);
				vwapVisible = Boolean(document.getElementById("indVwap")?.checked);
				volVisible = Boolean(document.getElementById("indVol")?.checked);
				macdVisible = Boolean(document.getElementById("indMacd")?.checked);
				kdjVisible = Boolean(document.getElementById("indKdj")?.checked);
				bollVisible = Boolean(document.getElementById("indBoll")?.checked);
				rsiVisible = Boolean(document.getElementById("indRsi")?.checked);
				atrVisible = Boolean(document.getElementById("indAtr")?.checked);
				syncToggleButtons();
			}
			function syncIndicatorConfigFromCommands(commands) {
				for (const command of Array.isArray(commands) ? commands : []) {
					const params = command?.params || {};
					if (command.name === "ma" && Array.isArray(params.periods) && params.periods.length) indicatorConfig.maPeriods = params.periods.map(Number).filter((value) => Number.isInteger(value) && value >= 2 && value <= 200);
					else if (command.name === "ema" && Number.isFinite(Number(params.period))) indicatorConfig.emaPeriod = Number(params.period);
					else if (command.name === "vol" && Number.isFinite(Number(params.ma_period))) indicatorConfig.volumeMa = Number(params.ma_period);
					else if (command.name === "boll") {
						if (Number.isFinite(Number(params.period))) indicatorConfig.bollPeriod = Number(params.period);
						if (Number.isFinite(Number(params.std_mult))) indicatorConfig.bollStd = Number(params.std_mult);
					} else if (command.name === "rsi" && Number.isFinite(Number(params.period))) indicatorConfig.rsiPeriod = Number(params.period);
					else if (command.name === "atr" && Number.isFinite(Number(params.period))) indicatorConfig.atrPeriod = Number(params.period);
				}
			}
			function registerOverlays() {
				if (!window.klinecharts || overlaysRegistered) return;
				let agentLabelCache = {
					key: "",
					placements: /* @__PURE__ */ new Map()
				}, labelMeasureContext = null;
				function wrapAgentLabelText(text, maxWidth, measure) {
					const lines = [];
					let line = "";
					for (const char of Array.from(text)) {
						if (line && measure(line + char) > maxWidth) {
							lines.push(line);
							line = "";
						}
						line += char;
					}
					if (line) lines.push(line);
					return lines;
				}
				function placeAgentLabels(entries, width, height) {
					const margin = 4, gap = 4, occupied = [], placements = /* @__PURE__ */ new Map();
					let comparisonsLeft = 3e4;
					const overlapArea = (a, b) => Math.max(0, Math.min(a.x + a.width + gap, b.x + b.width) - Math.max(a.x - gap, b.x)) * Math.max(0, Math.min(a.y + a.height + gap, b.y + b.height) - Math.max(a.y - gap, b.y));
					for (const entry of [...entries].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
						const clamp = (x, y) => ({
							x: Math.max(margin, Math.min(width - margin - entry.width, x)),
							y: Math.max(margin, Math.min(height - margin - entry.height, y)),
							width: entry.width,
							height: entry.height
						});
						let best = null, bestScore = Infinity;
						const step = entry.height + gap;
						const offsets = [0];
						for (let row = 1; row <= 12; row++) offsets.push(-row * step, row * step);
						search: for (const dx of [
							0,
							-entry.width - gap,
							entry.width + gap
						]) for (const dy of offsets) {
							if (occupied.length > comparisonsLeft) break search;
							comparisonsLeft -= occupied.length;
							const candidate = clamp(entry.x + dx, entry.y + dy);
							const area = occupied.reduce((total, box) => total + overlapArea(candidate, box), 0);
							const distance = Math.abs(candidate.x - entry.x) + Math.abs(candidate.y - entry.y);
							const score = area * 1e5 + distance;
							if (score < bestScore) {
								bestScore = score;
								best = candidate;
							}
							if (area === 0) break;
						}
						best ||= clamp(entry.x, entry.y);
						placements.set(entry.id, best);
						occupied.push(best);
					}
					return placements;
				}
				function agentLabelEntry(overlay, coordinates, width, height, measure) {
					if (!overlay || !coordinates?.length || coordinates.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
					const ex = overlay.extendData || {}, name = overlay.name;
					let text = String(ex.label || ""), x, y, anchor;
					if (name === "ftvHorizontalLine") {
						text = `${text} ${ex.price}`;
						anchor = {
							x: width - 6,
							y: coordinates[0].y
						};
						x = width - 6;
						y = anchor.y - 18;
						if (anchor.y < 0 || anchor.y > height) return null;
					} else {
						if (!text || name === "ftvTrendLine" && !ex.agent) return null;
						const needed = name === "ftvAgentChannel" ? 4 : 2;
						if (coordinates.length < needed) return null;
						const xs = coordinates.map((p) => p.x), ys = coordinates.map((p) => p.y);
						if (Math.max(...xs) < 0 || Math.min(...xs) > width || Math.max(...ys) < 0 || Math.min(...ys) > height) return null;
						if (name === "ftvAgentRectangle") {
							anchor = {
								x: Math.min(...xs),
								y: Math.min(...ys)
							};
							x = anchor.x + 6;
							y = anchor.y + 6;
						} else if (name === "ftvAgentChannel" || name === "ftvTrendLine") {
							anchor = {
								x: xs.reduce((a, b) => a + b) / xs.length,
								y: ys.reduce((a, b) => a + b) / ys.length
							};
							x = anchor.x;
							y = anchor.y - (name === "ftvTrendLine" ? 22 : 20);
						} else return null;
					}
					const lines = wrapAgentLabelText(text, Math.max(12, Math.min(280, width - 18)), measure);
					const labelWidth = Math.ceil(Math.max(...lines.map(measure))) + 10, labelHeight = lines.length * 15 + 4;
					if (name === "ftvHorizontalLine") x -= labelWidth;
					else if (name !== "ftvAgentRectangle") x -= labelWidth / 2;
					return {
						id: overlay.id,
						text,
						lines,
						x,
						y,
						width: labelWidth,
						height: labelHeight,
						anchor
					};
				}
				function agentDrawingLabelFigures(overlay, coordinates, bounding, fallback) {
					if (!(Number.isFinite(bounding?.width) && Number.isFinite(bounding?.height)) || !overlay?.id || typeof kchart === "undefined" || !kchart?.getOverlayById || !kchart?.convertToPixel) return [fallback];
					try {
						if (!labelMeasureContext) labelMeasureContext = document.createElement("canvas").getContext("2d");
						if (!labelMeasureContext) return [fallback];
						labelMeasureContext.font = "normal 11px sans-serif";
						const measure = (text) => Math.ceil(labelMeasureContext.measureText(text).width);
						const gutter = document.getElementById("percentAxis") ? rightAxisGutterWidth() : 0;
						const width = Math.max(0, bounding.width - gutter), height = bounding.height;
						if (width < 40 || height < 24) return [fallback];
						const ids = new Set((lastChartPayload?.chartCommands || []).filter((c) => [
							"DRAW_HORIZONTAL_LINE",
							"DRAW_AGENT_TREND_LINE",
							"DRAW_AGENT_CHANNEL",
							"DRAW_AGENT_RECTANGLE",
							"DRAW_AGENT_FIBONACCI",
							"DRAW_AGENT_POLYLINE",
							"DRAW_AGENT_ANNOTATION"
						].includes(c.type)).map((c) => c.id));
						ids.add(overlay.id);
						const entries = [];
						for (const id of ids) {
							const actual = id === overlay.id ? overlay : kchart.getOverlayById(id);
							if (!actual || actual.visible === false) continue;
							const entry = agentLabelEntry(actual, kchart.convertToPixel(actual.points, {
								paneId: "candle_pane",
								absolute: false
							}), width, height, measure);
							if (entry) entries.push(entry);
						}
						const own = entries.find((e) => e.id === overlay.id);
						if (!own) return [];
						const key = JSON.stringify([
							width,
							height,
							entries.slice().sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
						]);
						if (agentLabelCache.key !== key) agentLabelCache = {
							key,
							placements: placeAgentLabels(entries, width, height)
						};
						const box = agentLabelCache.placements.get(overlay.id);
						const figures = [], center = {
							x: box.x + box.width / 2,
							y: box.y + box.height / 2
						};
						if (Math.abs(box.x - own.x) + Math.abs(box.y - own.y) > 6) figures.push({
							type: "line",
							ignoreEvent: true,
							attrs: { coordinates: [own.anchor, center] },
							styles: {
								color: fallback.styles.backgroundColor,
								size: 1,
								style: "dashed",
								dashedValue: [2, 2]
							}
						});
						own.lines.forEach((line, index) => figures.push({
							...fallback,
							ignoreEvent: true,
							attrs: {
								x: box.x,
								y: box.y + index * 15,
								text: line,
								align: "left",
								baseline: "top"
							},
							styles: {
								...fallback.styles,
								family: "sans-serif"
							}
						}));
						return figures;
					} catch {
						return [fallback];
					}
				}
				try {
					window.klinecharts.registerOverlay({
						name: "ftvHorizontalLine",
						totalStep: 1,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates, bounding }) => {
							if (!coordinates?.length || !bounding) return [];
							const info = overlay?.extendData || {}, color = colorFor(info.colorName || "info");
							const y = coordinates[0].y;
							const gutter = document.getElementById("percentAxis") ? rightAxisGutterWidth() : 0;
							const right = Math.max(0, bounding.width - gutter);
							return [{
								type: "line",
								attrs: { coordinates: [{
									x: 0,
									y
								}, {
									x: right,
									y
								}] },
								styles: {
									color,
									size: 1.5
								}
							}, ...agentDrawingLabelFigures(overlay, coordinates, bounding, {
								type: "text",
								attrs: {
									x: right - 6,
									y: y - 10,
									text: `${info.label || ""} ${info.price}`,
									align: "right",
									baseline: "middle"
								},
								styles: {
									color: "#ffffff",
									backgroundColor: color,
									size: 11,
									paddingLeft: 5,
									paddingRight: 5,
									paddingTop: 2,
									paddingBottom: 2,
									borderRadius: 2
								}
							})];
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvTextMarker",
						totalStep: 1,
						createPointFigures: ({ overlay, coordinates }) => {
							const p = coordinates?.[0] || {
								x: 0,
								y: 0
							};
							const ex = overlay?.extendData || {};
							return [{
								type: "text",
								attrs: {
									x: p.x,
									y: p.y - 13,
									text: String(ex.text || ""),
									align: "center",
									baseline: "middle"
								},
								styles: {
									color: chartColors().labelText,
									backgroundColor: colorFor(ex.colorName),
									size: 11,
									paddingLeft: 5,
									paddingRight: 5,
									paddingTop: 2,
									paddingBottom: 2,
									borderRadius: 2
								}
							}];
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvTrendLine",
						totalStep: 2,
						createPointFigures: ({ overlay, coordinates, bounding }) => {
							if (!coordinates || coordinates.length < 2) return [];
							const ex = overlay?.extendData || {};
							const color = colorFor(ex.colorName || "danger");
							return [{
								type: "line",
								attrs: { coordinates: [{
									x: coordinates[0].x,
									y: coordinates[0].y
								}, {
									x: coordinates[1].x,
									y: coordinates[1].y
								}] },
								styles: {
									color,
									size: 2,
									dashedValue: [4, 4]
								}
							}, ...ex.agent ? agentDrawingLabelFigures(overlay, coordinates, bounding, {
								type: "text",
								attrs: {
									x: (coordinates[0].x + coordinates[1].x) / 2,
									y: (coordinates[0].y + coordinates[1].y) / 2 - 14,
									text: String(ex.label || ""),
									align: "center",
									baseline: "middle"
								},
								styles: {
									color: "#ffffff",
									backgroundColor: color,
									size: 11,
									paddingLeft: 5,
									paddingRight: 5,
									paddingTop: 2,
									paddingBottom: 2,
									borderRadius: 2
								}
							}) : [{
								type: "text",
								attrs: {
									x: (coordinates[0].x + coordinates[1].x) / 2,
									y: (coordinates[0].y + coordinates[1].y) / 2 - 14,
									text: String(ex.label || ""),
									align: "center",
									baseline: "middle"
								},
								styles: {
									color: ex.agent ? "#ffffff" : chartColors().labelText,
									backgroundColor: color,
									size: 11,
									paddingLeft: 5,
									paddingRight: 5,
									paddingTop: 2,
									paddingBottom: 2,
									borderRadius: 2
								}
							}]];
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvAgentChannel",
						totalStep: 5,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates, bounding }) => {
							if (!coordinates || coordinates.length < 4) return [];
							const [a, b, c, d] = coordinates;
							const ex = overlay?.extendData || {}, color = colorFor(ex.colorName || "info");
							const left = {
								x: (a.x + c.x) / 2,
								y: (a.y + c.y) / 2
							};
							const right = {
								x: (b.x + d.x) / 2,
								y: (b.y + d.y) / 2
							};
							const figures = [{
								type: "line",
								attrs: { coordinates: [a, b] },
								styles: {
									color,
									size: 2
								}
							}, {
								type: "line",
								attrs: { coordinates: [c, d] },
								styles: {
									color,
									size: 2
								}
							}];
							if (ex.showMidline) figures.push({
								type: "line",
								attrs: { coordinates: [left, right] },
								styles: {
									color,
									size: 1,
									style: "dashed",
									dashedValue: [4, 4]
								}
							});
							if (ex.label) figures.push(...agentDrawingLabelFigures(overlay, coordinates, bounding, {
								type: "text",
								attrs: {
									x: (left.x + right.x) / 2,
									y: (left.y + right.y) / 2 - 12,
									text: String(ex.label),
									align: "center",
									baseline: "middle"
								},
								styles: {
									color: "#ffffff",
									backgroundColor: color,
									size: 11,
									paddingLeft: 5,
									paddingRight: 5,
									paddingTop: 2,
									paddingBottom: 2,
									borderRadius: 2
								}
							}));
							return figures;
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvAgentRectangle",
						totalStep: 3,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates, bounding }) => {
							if (!coordinates || coordinates.length < 2) return [];
							const [a, b] = coordinates, ex = overlay?.extendData || {};
							const color = colorFor(ex.colorName || "info");
							const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y);
							const figures = [{
								type: "rect",
								attrs: {
									x: left,
									y: top,
									width: Math.abs(b.x - a.x),
									height: Math.abs(b.y - a.y)
								},
								styles: {
									style: ex.showFill ? "stroke_fill" : "stroke",
									color: `${color}18`,
									borderColor: color,
									borderSize: 1.5,
									borderStyle: "solid",
									borderRadius: 0
								}
							}];
							if (ex.label) figures.push(...agentDrawingLabelFigures(overlay, coordinates, bounding, {
								type: "text",
								attrs: {
									x: left + 6,
									y: top + 6,
									text: String(ex.label),
									align: "left",
									baseline: "top"
								},
								styles: {
									color: "#ffffff",
									backgroundColor: color,
									size: 11,
									paddingLeft: 5,
									paddingRight: 5,
									paddingTop: 2,
									paddingBottom: 2,
									borderRadius: 2
								}
							}));
							return figures;
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvCandleHighlight",
						totalStep: 1,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ coordinates, bounding }) => {
							if (!coordinates?.length || !bounding) return [];
							return [{
								type: "rect",
								attrs: {
									x: coordinates[0].x - 7,
									y: bounding.top,
									width: 14,
									height: bounding.height
								},
								styles: {
									style: "fill",
									color: chartColors().rangeFill,
									borderColor: chartColors().rangeBorder,
									borderSize: 1,
									borderStyle: "dashed",
									borderDashedValue: [3, 3],
									borderRadius: 2
								},
								ignoreEvent: true
							}];
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvRangeHighlight",
						totalStep: 2,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ coordinates, bounding }) => {
							if (!coordinates || coordinates.length < 2 || !bounding) return [];
							const x1 = Math.min(coordinates[0].x, coordinates[1].x);
							const x2 = Math.max(coordinates[0].x, coordinates[1].x);
							return [{
								type: "rect",
								attrs: {
									x: x1,
									y: bounding.top,
									width: Math.max(2, x2 - x1),
									height: bounding.height
								},
								styles: {
									style: "fill",
									color: chartColors().rangeFill,
									borderColor: chartColors().rangeBorder,
									borderSize: 1,
									borderStyle: "dashed",
									borderDashedValue: [4, 4],
									borderRadius: 2
								},
								ignoreEvent: true
							}];
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvUserRect",
						totalStep: 2,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates }) => {
							if (!coordinates || coordinates.length < 2) return [];
							const a = coordinates[0], b = coordinates[1], color = colorFor(overlay?.extendData?.colorName || "info");
							return [{
								type: "rect",
								attrs: {
									x: Math.min(a.x, b.x),
									y: Math.min(a.y, b.y),
									width: Math.abs(a.x - b.x),
									height: Math.abs(a.y - b.y)
								},
								styles: {
									style: "fill",
									color: "rgba(0,165,239,.10)",
									borderColor: color,
									borderSize: 1.4,
									borderStyle: "dashed",
									borderDashedValue: [4, 3]
								}
							}];
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvAgentPolyline",
						totalStep: 3,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates, bounding }) => {
							const ex = overlay?.extendData || {}, labels = ex.pointLabels || [];
							if (!coordinates || coordinates.length < 2 || coordinates.length !== labels.length) return [];
							const color = colorFor(ex.colorName || "info");
							const figures = coordinates.slice(1).flatMap((point, i) => {
								const segment = { coordinates: [coordinates[i], point] };
								return [{
									type: "line",
									ignoreEvent: true,
									attrs: segment,
									styles: {
										color: currentTheme() === "dark" ? "#17212d" : "#ffffff",
										size: 4
									}
								}, {
									type: "line",
									attrs: segment,
									styles: {
										color,
										size: 2
									}
								}];
							});
							const gutter = typeof document !== "undefined" && document.getElementById("percentAxis") ? rightAxisGutterWidth() : 0;
							const width = Number.isFinite(bounding?.width) ? Math.max(0, bounding.width - gutter) : void 0;
							const height = bounding?.height;
							const canPlace = Number.isFinite(width) && width > 40 && Number.isFinite(height) && height > 24;
							if (canPlace && !labelMeasureContext && typeof document !== "undefined") labelMeasureContext = document.createElement("canvas").getContext("2d");
							if (labelMeasureContext) labelMeasureContext.font = "normal 11px sans-serif";
							const measure = (text) => labelMeasureContext ? labelMeasureContext.measureText(text).width : Array.from(text).reduce((sum, char) => sum + (/[^\u0000-\u00ff]/.test(char) ? 11 : 6.5), 0);
							const entries = [];
							coordinates.forEach((point, i) => {
								const above = i === 0 || i === coordinates.length - 1 || point.y <= coordinates[i - 1].y && point.y <= coordinates[i + 1].y;
								const price = overlay?.points?.[i]?.value;
								const text = `${labels[i]}${Number.isFinite(price) ? " · " + formatPrice(price) : ""}`;
								const labelWidth = Math.ceil(measure(text)) + 12;
								entries.push({
									id: String(i).padStart(2, "0"),
									index: i,
									text,
									anchor: point,
									x: point.x - labelWidth / 2,
									y: point.y + (above ? -24 : 6),
									width: labelWidth,
									height: 19
								});
							});
							const visible = canPlace ? entries.filter((entry) => entry.anchor.x >= 0 && entry.anchor.x <= width && entry.anchor.y >= 0 && entry.anchor.y <= height) : entries;
							const placements = canPlace ? placeAgentLabels(visible, width, height) : /* @__PURE__ */ new Map();
							for (const entry of visible) {
								const box = placements.get(entry.id);
								if (box && Math.abs(box.x - entry.x) + Math.abs(box.y - entry.y) > 6) figures.push({
									type: "line",
									ignoreEvent: true,
									attrs: { coordinates: [entry.anchor, {
										x: box.x + box.width / 2,
										y: box.y + box.height / 2
									}] },
									styles: {
										color,
										size: 1,
										style: "dashed",
										dashedValue: [2, 2]
									}
								});
								figures.push({
									type: "text",
									ignoreEvent: true,
									attrs: box ? {
										x: box.x,
										y: box.y,
										text: entry.text,
										align: "left",
										baseline: "top"
									} : {
										x: entry.anchor.x,
										y: entry.anchor.y - 14,
										text: entry.text,
										align: "center",
										baseline: "middle"
									},
									styles: {
										color: "#ffffff",
										backgroundColor: color,
										size: 11,
										paddingLeft: 6,
										paddingRight: 6,
										paddingTop: 2,
										paddingBottom: 2,
										borderRadius: 2
									}
								});
							}
							return figures;
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvAgentAnnotation",
						totalStep: 1,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates, bounding }) => {
							const p = coordinates?.[0], ex = overlay?.extendData || {};
							if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return [];
							const color = colorFor(ex.colorName || "info");
							if (ex.annotationKind === "icon_annotation") {
								const segments = ex.annotationIcon === "arrow_up" ? [
									[{
										x: p.x,
										y: p.y + 8
									}, {
										x: p.x,
										y: p.y - 5
									}],
									[{
										x: p.x,
										y: p.y - 5
									}, {
										x: p.x - 5,
										y: p.y + 1
									}],
									[{
										x: p.x,
										y: p.y - 5
									}, {
										x: p.x + 5,
										y: p.y + 1
									}]
								] : ex.annotationIcon === "arrow_down" ? [
									[{
										x: p.x,
										y: p.y - 8
									}, {
										x: p.x,
										y: p.y + 5
									}],
									[{
										x: p.x,
										y: p.y + 5
									}, {
										x: p.x - 5,
										y: p.y - 1
									}],
									[{
										x: p.x,
										y: p.y + 5
									}, {
										x: p.x + 5,
										y: p.y - 1
									}]
								] : ex.annotationIcon === "diamond" ? [
									[{
										x: p.x,
										y: p.y - 6
									}, {
										x: p.x + 6,
										y: p.y
									}],
									[{
										x: p.x + 6,
										y: p.y
									}, {
										x: p.x,
										y: p.y + 6
									}],
									[{
										x: p.x,
										y: p.y + 6
									}, {
										x: p.x - 6,
										y: p.y
									}],
									[{
										x: p.x - 6,
										y: p.y
									}, {
										x: p.x,
										y: p.y - 6
									}]
								] : null;
								if (!segments) return [];
								const figures = segments.map((coordinates) => ({
									type: "line",
									attrs: { coordinates },
									styles: {
										color,
										size: 2
									}
								}));
								if (ex.label) figures.push({
									type: "text",
									attrs: {
										x: p.x + 9,
										y: p.y - 9,
										text: ex.label,
										align: "left",
										baseline: "middle"
									},
									styles: {
										color: "#ffffff",
										backgroundColor: color,
										size: 10,
										paddingLeft: 3,
										paddingRight: 3,
										paddingTop: 1,
										paddingBottom: 1,
										borderRadius: 2
									}
								});
								return figures;
							}
							if (typeof ex.text !== "string") return [];
							const display = ex.label ? `${ex.label} · ${ex.text}` : ex.text;
							const gutter = document.getElementById("percentAxis") ? rightAxisGutterWidth() : 0;
							const paneWidth = Number.isFinite(bounding?.width) ? bounding.width : 0;
							const plotRight = Math.max(8, paneWidth - gutter - 8);
							const rightHalf = p.x > plotRight / 2;
							return [{
								type: "text",
								attrs: {
									x: paneWidth > 0 ? Math.max(8, Math.min(p.x, plotRight)) : p.x,
									y: p.y - 14,
									text: display,
									align: rightHalf ? "right" : "left",
									baseline: "middle"
								},
								styles: {
									color: "#ffffff",
									backgroundColor: color,
									size: 11,
									paddingLeft: 5,
									paddingRight: 5,
									paddingTop: 2,
									paddingBottom: 2,
									borderRadius: 2
								}
							}];
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvPatternGroup",
						totalStep: 1,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates, bounding }) => {
							const ex = overlay?.extendData || {}, color = colorFor(ex.colorName || "info");
							if (!coordinates?.length) return [];
							const figures = [];
							if (ex.groupKind === "nine_count") {
								for (let i = 0; i < coordinates.length; i++) {
									const p = coordinates[i], mark = ex.marks?.[i];
									if (!mark || p.x < -12 || p.x > (bounding?.width || Infinity) + 12) continue;
									const directionColor = mark.direction === "up" ? chartColors().up : chartColors().down;
									const complete = mark.count === 9;
									figures.push({
										type: "text",
										ignoreEvent: true,
										attrs: {
											x: p.x,
											y: p.y + (mark.direction === "up" ? -14 : 14),
											text: String(mark.count),
											align: "center",
											baseline: mark.direction === "up" ? "bottom" : "top"
										},
										styles: complete ? {
											color: "#ffffff",
											backgroundColor: directionColor,
											size: 12,
											paddingLeft: 3,
											paddingRight: 3,
											paddingTop: 1,
											paddingBottom: 1,
											borderRadius: 2
										} : {
											color: directionColor,
											backgroundColor: "rgba(0,0,0,0)",
											size: 11,
											paddingLeft: 0,
											paddingRight: 0,
											paddingTop: 0,
											paddingBottom: 0,
											borderRadius: 0
										}
									});
								}
								return figures;
							}
							if (ex.platform) {
								if (coordinates.length < 2) return [];
								const a = coordinates[0], b = coordinates[1];
								figures.push({
									type: "rect",
									attrs: {
										x: Math.min(a.x, b.x),
										y: Math.min(a.y, b.y),
										width: Math.abs(a.x - b.x),
										height: Math.abs(a.y - b.y)
									},
									styles: {
										style: "stroke_fill",
										color: `${color}08`,
										borderColor: color,
										borderSize: 1.3,
										borderStyle: "solid"
									}
								});
								const tail = coordinates[ex.boundaryEndIndex];
								if (tail && tail.x > b.x) for (const y of [a.y, b.y]) figures.push({
									type: "line",
									ignoreEvent: true,
									attrs: { coordinates: [{
										x: b.x,
										y
									}, {
										x: tail.x,
										y
									}] },
									styles: {
										color,
										size: 1.1,
										style: "dashed",
										dashedValue: [4, 3]
									}
								});
								const stamp = (time) => (/* @__PURE__ */ new Date(time * 1e3)).toISOString().slice(5, 10).replace("-", "/");
								if (ex.confirmedAt && coordinates[2]) {
									const confirmed = coordinates[2], down = ex.breakDirection === "down";
									figures.push({
										type: "line",
										ignoreEvent: true,
										attrs: { coordinates: [{
											x: b.x,
											y: down ? b.y : a.y
										}, {
											x: confirmed.x,
											y: down ? b.y : a.y
										}] },
										styles: {
											color,
											size: 1.3,
											style: "dashed",
											dashedValue: [4, 3]
										}
									});
									const label = `${down ? "下破" : "上破"} ${stamp(ex.confirmedAt)}`;
									const plotRight = Math.max(12, (bounding?.width || Infinity) - rightAxisGutterWidth() - 8);
									const align = confirmed.x > plotRight - 52 ? "right" : "center";
									figures.push({
										type: "rect",
										ignoreEvent: true,
										attrs: {
											x: confirmed.x - 2,
											y: confirmed.y - 2,
											width: 4,
											height: 4
										},
										styles: {
											color,
											style: "fill"
										}
									});
									figures.push({
										type: "text",
										ignoreEvent: true,
										attrs: {
											x: Math.min(confirmed.x, plotRight),
											y: confirmed.y + (down ? -9 : 9),
											text: label,
											align,
											baseline: down ? "bottom" : "top"
										},
										styles: {
											color: "#ffffff",
											backgroundColor: color,
											size: 10,
											paddingLeft: 4,
											paddingRight: 4,
											paddingTop: 2,
											paddingBottom: 2,
											borderRadius: 2
										}
									});
								} else if (ex.status) figures.push({
									type: "text",
									ignoreEvent: true,
									attrs: {
										x: a.x + 5,
										y: a.y + 5,
										text: `平台 · ${ex.status}`,
										align: "left",
										baseline: "top"
									},
									styles: {
										color: "#ffffff",
										backgroundColor: color,
										size: 10,
										paddingLeft: 4,
										paddingRight: 4,
										paddingTop: 2,
										paddingBottom: 2,
										borderRadius: 2
									}
								});
								if (ex.invalidatedAt && coordinates[3]) {
									const failed = coordinates[3];
									figures.push({
										type: "text",
										ignoreEvent: true,
										attrs: {
											x: failed.x,
											y: failed.y - 9,
											text: `失效 ${stamp(ex.invalidatedAt)}`,
											align: "center",
											baseline: "bottom"
										},
										styles: {
											color: "#ffffff",
											backgroundColor: colorFor("danger"),
											size: 10,
											paddingLeft: 4,
											paddingRight: 4,
											paddingTop: 2,
											paddingBottom: 2,
											borderRadius: 2
										}
									});
								}
							} else {
								const anchors = ex.anchorCount || 0;
								if (ex.contextBeforeIndex != null && coordinates[ex.contextBeforeIndex] && coordinates[0]) figures.push({
									type: "line",
									ignoreEvent: true,
									attrs: { coordinates: [coordinates[ex.contextBeforeIndex], coordinates[0]] },
									styles: {
										color,
										size: 1.2,
										style: "dashed",
										dashedValue: [4, 3]
									}
								});
								for (let i = 1; i < anchors; i++) figures.push({
									type: "line",
									ignoreEvent: true,
									attrs: { coordinates: [coordinates[i - 1], coordinates[i]] },
									styles: {
										color,
										size: 1.8
									}
								});
								if (coordinates.length >= anchors + 2) figures.push({
									type: "line",
									ignoreEvent: true,
									attrs: { coordinates: [coordinates[anchors], coordinates[anchors + 1]] },
									styles: {
										color,
										size: 1.5,
										style: "dashed",
										dashedValue: [4, 3]
									}
								});
								if (ex.confirmedIndex != null && coordinates[ex.confirmedIndex]) {
									const confirmed = coordinates[ex.confirmedIndex];
									const plotRight = Math.max(12, (bounding?.width || Infinity) - rightAxisGutterWidth() - 8);
									figures.push({
										type: "rect",
										ignoreEvent: true,
										attrs: {
											x: confirmed.x - 2,
											y: confirmed.y - 2,
											width: 4,
											height: 4
										},
										styles: {
											color,
											style: "fill"
										}
									});
									figures.push({
										type: "text",
										ignoreEvent: true,
										attrs: {
											x: Math.min(confirmed.x, plotRight),
											y: confirmed.y + (ex.breakDirection === "down" ? -9 : 9),
											text: `突破 ${(/* @__PURE__ */ new Date(ex.confirmedAt * 1e3)).toISOString().slice(5, 10).replace("-", "/")}`,
											align: confirmed.x > plotRight - 52 ? "right" : "center",
											baseline: ex.breakDirection === "down" ? "bottom" : "top"
										},
										styles: {
											color: "#ffffff",
											backgroundColor: color,
											size: 10,
											paddingLeft: 4,
											paddingRight: 4,
											paddingTop: 2,
											paddingBottom: 2,
											borderRadius: 2
										}
									});
								}
								for (let i = 0; i < anchors; i++) {
									const p = coordinates[i], label = ex.anchorLabels?.[i] ?? String(i + 1);
									if (!label) continue;
									const below = ex.anchorSides?.[i] === "low" && (!Number.isFinite(bounding?.height) || p.y + 30 <= bounding.height);
									figures.push({
										type: "text",
										ignoreEvent: true,
										attrs: {
											x: p.x,
											y: p.y + (below ? 16 : -16),
											text: label,
											align: "center",
											baseline: below ? "top" : "bottom"
										},
										styles: {
											color: "#ffffff",
											backgroundColor: color,
											size: 10,
											paddingLeft: 4,
											paddingRight: 4,
											paddingTop: 2,
											paddingBottom: 2,
											borderRadius: 2
										}
									});
								}
							}
							if (!ex.platform && ex.status && coordinates[0]) {
								const bottom = ex.patternType?.endsWith("_bottom");
								figures.push({
									type: "text",
									ignoreEvent: true,
									attrs: {
										x: coordinates[0].x + 8,
										y: coordinates[0].y + (bottom ? -20 : 12),
										text: `${ex.label || {
											double_bottom: "双底",
											double_top: "双顶",
											head_shoulders_bottom: "头肩底",
											head_shoulders_top: "头肩顶"
										}[ex.patternType] || "形态"} · ${ex.status}`,
										align: "left",
										baseline: bottom ? "bottom" : "top"
									},
									styles: {
										color: "#ffffff",
										backgroundColor: color,
										size: 10,
										paddingLeft: 4,
										paddingRight: 4,
										paddingTop: 2,
										paddingBottom: 2,
										borderRadius: 2
									}
								});
							}
							return figures;
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvAgentFibonacci",
						totalStep: 3,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates }) => {
							const ex = overlay?.extendData || {}, levels = ex.levels || [];
							if (!coordinates || coordinates.length !== 2 + levels.length * 2) return [];
							const color = colorFor(ex.colorName || "info");
							const labelOrder = levels.map((level, i) => ({
								i,
								y: coordinates[3 + i * 2]?.y,
								priority: level.ratio === .618 ? 0 : level.ratio === 0 || level.ratio === 1 ? 1 : 2
							})).filter((item) => Number.isFinite(item.y)).sort((a, b) => a.priority - b.priority || a.i - b.i);
							const labeled = [];
							for (const item of labelOrder) if (labeled.every((other) => Math.abs(other.y - item.y) >= 16)) labeled.push(item);
							const labeledIndices = new Set(labeled.map((item) => item.i));
							return levels.flatMap((level, i) => {
								const a = coordinates[2 + i * 2], b = coordinates[3 + i * 2];
								const figures = [{
									type: "line",
									attrs: { coordinates: [a, b] },
									styles: {
										color,
										size: level.ratio === .618 ? 2 : 1,
										style: "dashed",
										dashedValue: [3, 3]
									}
								}];
								if (labeledIndices.has(i)) figures.push({
									type: "text",
									attrs: {
										x: Math.max(a.x, b.x) - 3,
										y: b.y - 8,
										text: `${level.ratio} · ${formatPrice(level.price)}`,
										align: "right",
										baseline: "middle"
									},
									styles: {
										color: "#ffffff",
										backgroundColor: color,
										size: 10,
										paddingLeft: 3,
										paddingRight: 3,
										paddingTop: 1,
										paddingBottom: 1,
										borderRadius: 2
									}
								});
								return figures;
							});
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvFibonacci",
						totalStep: 2,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates }) => {
							if (!coordinates || coordinates.length < 2) return [];
							const a = coordinates[0], b = coordinates[1], color = colorFor(overlay?.extendData?.colorName || "warning");
							const levels = [
								0,
								.236,
								.382,
								.5,
								.618,
								.786,
								1
							];
							const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
							return levels.flatMap((level) => {
								const y = a.y + (b.y - a.y) * level;
								return [{
									type: "line",
									attrs: { coordinates: [{
										x: left,
										y
									}, {
										x: right,
										y
									}] },
									styles: {
										color,
										size: 1,
										dashedValue: [3, 3]
									}
								}, {
									type: "text",
									attrs: {
										x: right - 3,
										y: y - 7,
										text: String(level),
										align: "right",
										baseline: "middle"
									},
									styles: {
										color,
										backgroundColor: color,
										size: 9,
										paddingLeft: 3,
										paddingRight: 3,
										paddingTop: 1,
										paddingBottom: 1,
										borderRadius: 2
									}
								}];
							});
						}
					});
					window.klinecharts.registerOverlay({
						name: "ftvPriceAlert",
						totalStep: 1,
						needDefaultPointFigure: false,
						needDefaultXAxisFigure: false,
						needDefaultYAxisFigure: false,
						createPointFigures: ({ overlay, coordinates }) => {
							if (!coordinates?.length) return [];
							const point = coordinates[0];
							const info = overlay?.extendData || {};
							const color = chartColors().semantic.warning;
							const text = `${t("alert")} ${formatPrice(info.price)}${info.note ? ` · ${info.note}` : ""}`;
							const chartWidth = document.getElementById("klineChart")?.clientWidth || point.x;
							return [{
								type: "line",
								attrs: { coordinates: [{
									x: 0,
									y: point.y
								}, {
									x: chartWidth,
									y: point.y
								}] },
								styles: {
									color,
									size: 1.2,
									dashedValue: [5, 4]
								},
								ignoreEvent: true
							}, {
								type: "text",
								attrs: {
									x: chartWidth - 5,
									y: point.y - 10,
									text,
									align: "right",
									baseline: "middle"
								},
								styles: {
									color: chartColors().labelText,
									backgroundColor: color,
									size: 10,
									paddingLeft: 4,
									paddingRight: 4,
									paddingTop: 2,
									paddingBottom: 2,
									borderRadius: 2
								},
								ignoreEvent: true
							}];
						}
					});
					function makeLineIndicator(name, shortName, series, figureKeys, paletteName) {
						window.klinecharts.registerIndicator({
							name,
							shortName,
							series: series || "normal",
							precision: 2,
							...name === "ftvEMA" ? { createTooltipDataSource: () => ({
								name: "",
								calcParamsText: "",
								values: []
							}) } : {},
							calc: (dataList, indicator) => {
								const maps = indicator?.extendData && indicator.extendData.maps || {};
								return (dataList || []).map((k) => {
									const row = {};
									for (const key of figureKeys) {
										const v = (maps[key] || {})[k.timestamp];
										if (v !== void 0 && v !== null && Number.isFinite(v)) row[key] = v;
									}
									return row;
								});
							},
							figures: figureKeys.map((key, i) => ({
								key,
								title: key.toUpperCase() + ": ",
								type: "line",
								attrs: (params) => {
									const cur = params?.coordinate?.current;
									const nxt = params?.coordinate?.next;
									if (!cur || cur[key] === void 0 || cur[key] === null) return null;
									if (!nxt || nxt[key] === void 0 || nxt[key] === null) return null;
									return { coordinates: [{
										x: cur.x,
										y: cur[key]
									}, {
										x: nxt.x,
										y: nxt[key]
									}] };
								},
								styles: () => {
									const colors = chartColors()[paletteName];
									return {
										color: colors[i % colors.length],
										size: 1.5
									};
								}
							}))
						});
					}
					makeLineIndicator("ftvEMA", "EMA", "price", ["ema"], "ema");
					makeLineIndicator("ftvBOLL", "BOLL", "price", [
						"mid",
						"upper",
						"lower"
					], "boll");
					makeLineIndicator("ftvMACD", "MACD", "normal", ["dif", "dea"], "macd");
					makeLineIndicator("ftvRSI", "RSI", "normal", ["rsi"], "rsi");
					makeLineIndicator("ftvATR", "ATR", "normal", ["atr"], "atr");
					window.klinecharts.registerIndicator({
						name: "ftvMACDHist",
						shortName: "HIST",
						series: "normal",
						precision: 2,
						calc: (dataList, indicator) => {
							const map = indicator?.extendData && indicator.extendData.maps && indicator.extendData.maps.hist || {};
							return (dataList || []).map((k) => {
								const v = map[k.timestamp];
								return v !== void 0 && Number.isFinite(v) ? { hist: v } : {};
							});
						},
						figures: [{
							key: "hist",
							title: "HIST: ",
							type: "bar",
							baseValue: 0,
							styles: ({ current }) => ({ color: Number(current?.indicatorData?.hist || 0) >= 0 ? chartColors().upBar : chartColors().downBar })
						}]
					});
					makeLineIndicator("ftvKDJ", "KDJ", "normal", [
						"k",
						"d",
						"j"
					], "kdj");
					function registerVolumeIndicator(name, unit) {
						window.klinecharts.registerIndicator({
							name,
							shortName: "VOL",
							series: "normal",
							precision: 0,
							calc: (dataList, indicator) => {
								const maMap = indicator?.extendData && indicator.extendData.maps && indicator.extendData.maps.vol_ma || {};
								return (dataList || []).map((k) => {
									const row = { vol: Number(k.volume || 0) / unit.scale };
									const v = maMap[k.timestamp];
									if (v !== void 0 && Number.isFinite(v)) row.vol_ma = v / unit.scale;
									return row;
								});
							},
							figures: [{
								key: "vol",
								title: `VOL(${unit.label}): `,
								type: "bar",
								baseValue: 0,
								styles: ({ current }) => {
									const candle = current?.kLineData;
									return { color: Number(candle?.close) >= Number(candle?.open) ? chartColors().upBar : chartColors().downBar };
								}
							}, {
								key: "vol_ma",
								title: `MA(${unit.label}): `,
								type: "line",
								attrs: (params) => {
									const cur = params?.coordinate?.current;
									const nxt = params?.coordinate?.next;
									if (!cur || cur.vol_ma === void 0 || !nxt || nxt.vol_ma === void 0) return null;
									return { coordinates: [{
										x: cur.x,
										y: cur.vol_ma
									}, {
										x: nxt.x,
										y: nxt.vol_ma
									}] };
								},
								styles: () => ({
									color: chartColors().ma[0],
									size: 1.7
								})
							}]
						});
					}
					registerVolumeIndicator("ftvVOLWan", {
						label: "万",
						scale: 1e4
					});
					registerVolumeIndicator("ftvVOLK", {
						label: "K",
						scale: 1e3
					});
					overlaysRegistered = true;
				} catch (e) {
					console.warn("registerOverlays", e);
				}
			}
			function initChart() {
				if (kchart) return;
				if (!window.klinecharts?.init) {
					const vendor = window.__FTV_KLINECHARTS_VENDOR__ || {};
					const reason = vendor.error ? `vendor 执行异常：${vendor.error}` : vendor.started ? "vendor 已执行但未导出 window.klinecharts" : "图表依赖未加载";
					const el = document.getElementById("klineChart");
					el.textContent = `klinecharts 加载失败：${reason}`;
					return;
				}
				registerOverlays();
				kchart = window.klinecharts.init(document.getElementById("klineChart"), {
					locale: "zh-CN",
					timezone: exchangeTimezone || "Asia/Shanghai",
					styles: chartStyles()
				});
				applyPaneLayouts();
				try {
					kchart.subscribeAction("onCandleBarClick", onCandleBarClick);
				} catch (e) {
					console.warn(e);
				}
				try {
					kchart.subscribeAction("onCrosshairChange", onCrosshairChange);
				} catch (e) {
					console.warn(e);
				}
				try {
					kchart.subscribeAction("onVisibleRangeChange", scheduleChartOverlayRender);
				} catch (e) {
					console.warn(e);
				}
				initChartContextMenu();
				window.addEventListener("resize", scheduleChartResize);
			}
			function applyPaneLayouts() {
				if (!kchart) return;
				for (const name of ["candle", ...indicatorPaneOrder]) {
					const options = name === "candle" ? PANE_LAYOUTS.candle : paneLayout(name);
					try {
						kchart.setPaneOptions(options);
					} catch (e) {
						console.warn("pane layout", options.id, e);
					}
				}
			}
			function paneLayout(name) {
				return {
					...PANE_LAYOUTS[name],
					minHeight: 32,
					gap: {
						...PANE_LAYOUTS[name].gap,
						top: collapsedIndicatorPanes.has(name) ? 27 : PANE_LAYOUTS[name].gap.top
					},
					height: PANE_HEIGHTS[name]
				};
			}
			function refreshChartTheme() {
				if (!kchart) return;
				try {
					kchart.setStyles(chartStyles());
					applyPaneLayouts();
				} catch (e) {
					console.warn("chart theme", e);
				}
			}
			function clearOverlays() {
				if (!kchart) return;
				try {
					kchart.removeOverlay({ groupId: "analysis" });
				} catch {}
				try {
					kchart.removeOverlay({ groupId: "selection" });
				} catch {}
				selectionOverlayId = null;
			}
			function formatPrice(value) {
				const number = Number(value);
				return Number.isFinite(number) ? number.toLocaleString(void 0, {
					minimumFractionDigits: 0,
					maximumFractionDigits: 2
				}) : "--";
			}
			function activePriceAlerts() {
				return priceAlerts.filter((alert) => alert.symbol === currentSymbol);
			}
			function clearPriceAlertOverlays() {
				for (const id of priceAlertOverlayIds) try {
					kchart.removeOverlay({ id });
				} catch {}
				priceAlertOverlayIds = [];
				const layer = document.getElementById("priceAlertLayer");
				if (layer) layer.innerHTML = "";
			}
			function drawPriceAlertOverlays() {
				clearPriceAlertOverlays();
				if (!kchart || !currentCandles.length) return;
				const layer = document.getElementById("priceAlertLayer");
				if (!layer) return;
				const lastTimestamp = Number(currentCandles[currentCandles.length - 1]?.time) * 1e3;
				if (!Number.isFinite(lastTimestamp)) return;
				const lines = [];
				for (const alert of activePriceAlerts()) try {
					const converted = kchart.convertToPixel?.([{
						timestamp: lastTimestamp,
						value: alert.price
					}], {
						paneId: "candle_pane",
						absolute: true
					});
					const point = Array.isArray(converted) ? converted[0] : converted;
					const y = Number(point?.y);
					if (!Number.isFinite(y) || y < 0 || y > layer.clientHeight) continue;
					lines.push(`<div class="price-alert-line" style="top:${y}px"><span>${escapeHtml(`${t("alert")} ${formatPrice(alert.price)}${alert.note ? ` · ${alert.note}` : ""}`)}</span></div>`);
				} catch (error) {
					console.warn("price alert overlay", error);
				}
				layer.innerHTML = lines.join("");
			}
			function renderPriceAlerts() {
				const list = document.getElementById("alertList");
				if (!list) return;
				const alerts = activePriceAlerts();
				if (!alerts.length) {
					list.innerHTML = `<div class="alert-empty">${escapeHtml(t("alertEmpty"))}</div>`;
					return;
				}
				list.innerHTML = alerts.map((alert) => `<div class="alert-item"><span class="alert-item-main">${escapeHtml(formatPrice(alert.price))}${alert.note ? ` · ${escapeHtml(alert.note)}` : ""}</span><button class="btn icon-btn" type="button" data-remove-alert-id="${escapeHtml(alert.id)}" aria-label="${escapeHtml(t("alertRemoved"))}" title="${escapeHtml(t("alertRemoved"))}">&times;</button></div>`).join("");
			}
			function addPriceAlert() {
				const price = Number(document.getElementById("alertPriceInput")?.value);
				const note = String(document.getElementById("alertNoteInput")?.value || "").trim().slice(0, 32);
				if (!currentSymbol || !Number.isFinite(price) || price <= 0) {
					setChartStatus(t("alertPrice"));
					return;
				}
				if (priceAlerts.length >= MAX_PRICE_ALERTS) return;
				const existing = priceAlerts.find((alert) => alert.symbol === currentSymbol && Math.abs(alert.price - price) < 1e-6);
				if (existing) existing.note = note || existing.note;
				else priceAlerts.push({
					id: `${currentSymbol}:${price}:${Date.now()}`,
					symbol: currentSymbol,
					price,
					note
				});
				document.getElementById("alertPriceInput").value = "";
				document.getElementById("alertNoteInput").value = "";
				renderPriceAlerts();
				drawPriceAlertOverlays();
				saveWorkspacePreferences();
				setChartStatus(t("alertAdded"));
				window.setTimeout(() => setChartStatus(""), 1e3);
			}
			function removePriceAlert(id) {
				priceAlerts = priceAlerts.filter((alert) => alert.id !== id);
				renderPriceAlerts();
				drawPriceAlertOverlays();
				saveWorkspacePreferences();
				setChartStatus(t("alertRemoved"));
				window.setTimeout(() => setChartStatus(""), 900);
			}
			function drawMaLayer() {
				const layer = document.getElementById("maLayer");
				if (layer) layer.innerHTML = "";
				renderChartMeta(crosshairCandle || currentCandles.at(-1));
			}
			const comparisonDateFormatters = /* @__PURE__ */ new Map();
			const comparisonLookupCache = /* @__PURE__ */ new WeakMap();
			function comparisonDateKey(time, zone) {
				const seconds = Number(time);
				if (!Number.isFinite(seconds)) return "";
				const timezone = zone || "Asia/Shanghai";
				let formatter = comparisonDateFormatters.get(timezone);
				if (!formatter) {
					try {
						formatter = new Intl.DateTimeFormat("en-CA", {
							timeZone: timezone,
							year: "numeric",
							month: "2-digit",
							day: "2-digit"
						});
					} catch {
						return "";
					}
					comparisonDateFormatters.set(timezone, formatter);
				}
				const parts = Object.fromEntries(formatter.formatToParts(/* @__PURE__ */ new Date(seconds * 1e3)).map((part) => [part.type, part.value]));
				return `${parts.year}-${parts.month}-${parts.day}`;
			}
			function comparisonTimezone(series) {
				if (series.exchange_timezone) return series.exchange_timezone;
				const symbol = String(series.symbol || "").toUpperCase();
				if (symbol.endsWith(".US") || /^100\.(NDX|SPX|DJI|DJIA)$/.test(symbol)) return "America/New_York";
				if (symbol.endsWith(".HK") || symbol === "100.HSI") return "Asia/Hong_Kong";
				return exchangeTimezone || "Asia/Shanghai";
			}
			function comparisonSessionKey(time, zone, minute) {
				return minute ? String(Number(time)) : comparisonDateKey(time, zone);
			}
			function comparisonLookup(series) {
				const minute = isIntradayRange();
				const zone = comparisonTimezone(series);
				const cached = comparisonLookupCache.get(series.rows);
				if (cached?.zone === zone && cached.minute === minute) return cached.values;
				const values = /* @__PURE__ */ new Map();
				for (const row of series.rows || []) {
					const close = Number(row?.close);
					const key = comparisonSessionKey(row?.time, zone, minute);
					if (key && Number.isFinite(close) && close > 0) values.set(key, close);
				}
				comparisonLookupCache.set(series.rows, {
					zone,
					minute,
					values
				});
				return values;
			}
			function comparisonSharedBase(primaryRows, seriesList, primaryZone, minute) {
				const visible = seriesList.filter((series) => series.visible !== false);
				if (!visible.length) return null;
				const lookups = visible.map(comparisonLookup);
				return primaryRows.find((row) => {
					const key = comparisonSessionKey(row.time, primaryZone, minute);
					return Number(row.close) > 0 && lookups.every((lookup) => lookup.has(key));
				}) || null;
			}
			function comparisonAlignedRows(primaryRows, series, primaryZone, minute, sharedBase = null) {
				const lookup = comparisonLookup(series);
				const sharedKey = sharedBase && comparisonSessionKey(sharedBase.time, primaryZone, minute);
				let primaryBase = sharedKey && lookup.has(sharedKey) ? Number(sharedBase.close) : null;
				let compareBase = primaryBase === null ? null : lookup.get(sharedKey);
				let previousRaw = null, previousKey = "", missingBars = 0;
				return primaryRows.map((row) => {
					const key = comparisonSessionKey(row.time, primaryZone, minute);
					const actual = lookup.get(key);
					if (Number.isFinite(actual)) {
						previousRaw = actual;
						previousKey = key;
						missingBars = 0;
					} else missingBars++;
					const carried = !minute && previousRaw !== null && missingBars <= 5;
					const raw = Number.isFinite(actual) ? actual : carried ? previousRaw : void 0;
					const primaryClose = Number(row.close);
					if (!Number.isFinite(raw) || !Number.isFinite(primaryClose) || primaryClose <= 0) return null;
					if (primaryBase === null) {
						primaryBase = primaryClose;
						compareBase = raw;
					}
					return {
						time: Number(row.time),
						raw,
						value: primaryBase * raw / compareBase,
						base: compareBase,
						sourceKey: previousKey
					};
				});
			}
			function comparisonBaseline(primaryRows = cropRowsForRange(currentCandles)) {
				const minute = isIntradayRange();
				const active = comparisonSeries.filter((series) => series.visible !== false && series.interval === comparisonInterval());
				return {
					minute,
					active,
					shared: comparisonSharedBase(primaryRows, active, exchangeTimezone, minute)
				};
			}
			function renderComparisonLegend(candle = crosshairCandle || currentCandles.at(-1)) {
				const legend = document.getElementById("comparisonLegend");
				if (!legend) return;
				legend.hidden = !comparisonSeries.length;
				const button = document.getElementById("compareMenuBtn");
				if (button) button.textContent = comparisonSeries.length ? `${t("compare")} (${comparisonSeries.length})` : t("compare");
				if (!comparisonSeries.length) {
					legend.innerHTML = "";
					comparisonLegendStructureKey = "";
					return;
				}
				const primaryRows = cropRowsForRange(currentCandles);
				const baseline = comparisonBaseline(primaryRows);
				const baseKey = baseline.shared ? comparisonSessionKey(baseline.shared.time, exchangeTimezone, baseline.minute) : "";
				const structureKey = JSON.stringify([
					viewLanguage,
					baseKey,
					Boolean(baseline.active.length && !baseline.shared),
					comparisonSeries.map((series) => [
						series.symbol,
						series.name,
						series.color
					])
				]);
				if (structureKey !== comparisonLegendStructureKey) {
					const dateLabel = baseKey ? baseKey.slice(0, 10).replaceAll("-", "/") : "";
					legend.innerHTML = `<span class="comparison-legend-label">${escapeHtml(baseline.shared ? `${viewLanguage === "zh" ? "基准" : "Base"} ${dateLabel} · 0%` : viewLanguage === "zh" ? "无共同交易日 · 各线分别对齐" : "No shared date · each line aligned separately")}</span>` + comparisonSeries.map((series, index) => {
						const name = escapeHtml(series.name || series.symbol);
						const symbol = escapeHtml(series.symbol);
						const color = series.color || COMPARISON_COLORS[index % COMPARISON_COLORS.length];
						return `<button type="button" class="comparison-legend-item" data-toggle-compare-symbol="${symbol}" title="${symbol} · ${escapeHtml(t("comparisonToggle"))}" style="--line-color:${color}"><span class="swatch"></span><span class="name">${name}</span><span class="price">--</span></button><button type="button" class="comparison-legend-remove" data-remove-compare-symbol="${symbol}" aria-label="${escapeHtml(t("comparisonRemove"))} ${name}" title="${escapeHtml(t("comparisonRemove"))}">×</button>`;
					}).join("");
					comparisonLegendStructureKey = structureKey;
				}
				const minute = isIntradayRange();
				const key = candle ? comparisonSessionKey(candle.time, exchangeTimezone, minute) : "";
				const items = legend.querySelectorAll(".comparison-legend-item");
				comparisonSeries.forEach((series, index) => {
					const item = items[index];
					if (!item) return;
					item.setAttribute("aria-pressed", String(series.visible !== false));
					const aligned = comparisonAlignedRows(primaryRows, series, exchangeTimezone, minute, baseline.shared);
					const latest = series.interval === comparisonInterval() && candle ? aligned.filter((point) => point && point.time <= candle.time).at(-1) : null;
					const raw = latest?.raw;
					const price = Number.isFinite(raw) ? formatTickerNumber(raw) : "--";
					const base = latest?.base;
					const change = Number.isFinite(raw) && Number.isFinite(base) && base > 0 ? (raw / base - 1) * 100 : null;
					const latestKey = latest?.sourceKey || "";
					const age = latestKey && latestKey !== key ? ` · ${viewLanguage === "zh" ? "截至" : "as of "}${latestKey.slice(5, 10).replace("-", "/")}` : "";
					const display = change === null ? price : `${change >= 0 ? "+" : ""}${change.toFixed(2)}% · ${price}${age}`;
					const value = item.querySelector(".price");
					if (value && value.textContent !== display) value.textContent = display;
				});
			}
			function drawComparisonLayer() {
				renderComparisonLegend();
				if (!kchart) return;
				const nextState = {
					candles: currentCandles,
					first: currentCandles[0]?.time,
					last: currentCandles.at(-1)?.time,
					range: currentRangeKey,
					interval: comparisonInterval(),
					timezone: exchangeTimezone,
					series: comparisonSeries.map((item) => ({
						symbol: item.symbol,
						rows: item.rows,
						visible: item.visible,
						interval: item.interval,
						color: item.color
					}))
				};
				const previous = comparisonRenderState;
				if (previous && previous.candles === nextState.candles && previous.first === nextState.first && previous.last === nextState.last && previous.range === nextState.range && previous.interval === nextState.interval && previous.timezone === nextState.timezone && previous.series.length === nextState.series.length && previous.series.every((item, index) => {
					const next = nextState.series[index];
					return item.symbol === next.symbol && item.rows === next.rows && item.visible === next.visible && item.interval === next.interval && item.color === next.color;
				})) return;
				comparisonRenderState = nextState;
				for (const name of activeComparisonIndicators) try {
					kchart.removeIndicator("candle_pane", name);
				} catch {}
				activeComparisonIndicators.clear();
				if (currentCandles.length < 2) return;
				const primaryRows = cropRowsForRange(currentCandles);
				const baseline = comparisonBaseline(primaryRows);
				const minute = baseline.minute;
				comparisonSeries.forEach((series, index) => {
					if (series.visible === false || series.interval !== nextState.interval) return;
					const aligned = comparisonAlignedRows(primaryRows, series, exchangeTimezone, minute, baseline.shared);
					if (aligned.filter(Boolean).length < 2) return;
					const map = Object.fromEntries(aligned.filter(Boolean).map((point) => [point.time * 1e3, point.value]));
					const color = series.color || COMPARISON_COLORS[index % COMPARISON_COLORS.length];
					try {
						const name = registerComparisonIndicator(color);
						if (!name) return;
						kchart.createIndicator({
							name,
							extendData: { map }
						}, true, { id: "candle_pane" });
						activeComparisonIndicators.add(name);
					} catch (error) {
						console.warn("comparison line", error);
					}
				});
			}
			function renderComparisons() {
				const list = document.getElementById("compareList");
				if (!list) return;
				document.querySelectorAll("[data-compare-symbol]").forEach((button) => {
					button.disabled = button.dataset.compareSymbol === currentSymbol || comparisonSeries.some((series) => series.symbol === button.dataset.compareSymbol);
				});
				if (!comparisonSeries.length) list.innerHTML = `<div class="alert-empty">${escapeHtml(t("compareEmpty"))}</div>`;
				else list.innerHTML = comparisonSeries.map((item, index) => {
					const symbol = escapeHtml(item.symbol);
					const name = escapeHtml(item.name || item.symbol);
					return `<div class="compare-item"><span class="compare-item-main"><span style="color:${item.color || COMPARISON_COLORS[index % COMPARISON_COLORS.length]}">●</span> ${name} <span class="muted">${symbol}</span></span><button class="btn icon-btn" type="button" data-remove-compare-symbol="${symbol}" aria-label="${escapeHtml(t("comparisonRemove"))}" title="${escapeHtml(t("comparisonRemove"))}">&times;</button></div>`;
				}).join("");
				drawComparisonLayer();
				refreshPercentAxis();
			}
			function comparisonInterval() {
				return isIntradayRange() ? "minute" : currentInterval;
			}
			async function fetchComparisonSeries(symbol) {
				const interval = comparisonInterval();
				const intraday = interval === "minute";
				const tool = intraday || interval !== "day" ? "fetch_candles" : "fetch_comparison_candles";
				const args = intraday ? {
					symbol,
					interval: "minute",
					interval_value: intradayIntervalValue(),
					session_count: intradaySessionCount(),
					limit: rangeFetchLimit(),
					adjust: "none"
				} : interval === "day" ? {
					symbol,
					limit: Math.max(120, rangeFetchLimit())
				} : {
					symbol,
					interval,
					limit: Math.max(120, rangeFetchLimit()),
					adjust: "none"
				};
				const result = await callMarketTool(tool, args);
				const data = result?.structuredContent || result || {};
				if (!data.ok || !Array.isArray(data.rows) || data.rows.length < 2) throw new Error(data.message || data.error || "comparison data unavailable");
				return {
					rows: data.rows,
					name: data.name,
					symbol: data.symbol,
					exchange_timezone: data.exchange_timezone,
					interval,
					requestedLimit: args.limit
				};
			}
			async function resolveComparisonInput(input) {
				const raw = String(input || "").trim();
				const canonical = normalizeSymbolInput(raw);
				if (/^[A-Z0-9_-]+\.(XSHG|XSHE|BJSE|HK|US|HSI|NDX|SPX|DJI|DJIA)$/.test(canonical)) return {
					symbol: canonical,
					name: ""
				};
				const exactLocal = localDirectorySearch(raw).find((item) => String(item.name || "").trim().toLocaleLowerCase() === raw.toLocaleLowerCase());
				if (exactLocal) return {
					symbol: normalizeSymbolInput(exactLocal.symbol),
					name: exactLocal.name
				};
				const result = await callTool("search_symbols", {
					query: raw,
					limit: 8
				}, { timeoutMs: 5e3 });
				const data = result?.structuredContent || result || {};
				if (result?.isError || !data.ok) throw new Error(data.message || data.error || t("compareNotFound"));
				const matches = (Array.isArray(data.results) ? data.results : []).filter((item) => item?.symbol);
				const exact = matches.find((item) => String(item.name || "").trim().toLocaleLowerCase() === raw.toLocaleLowerCase());
				if (exact) return {
					symbol: normalizeSymbolInput(exact.symbol),
					name: exact.name
				};
				if (matches.length === 1) return {
					symbol: normalizeSymbolInput(matches[0].symbol),
					name: matches[0].name
				};
				throw new Error(t(matches.length ? "compareAmbiguous" : "compareNotFound"));
			}
			async function addComparison(symbol, name = "", visible = true) {
				const input = String(symbol || "").trim();
				if (!input) return;
				if (comparisonSeries.length >= MAX_COMPARISONS) {
					setChartStatus(t("compareLimit"));
					return;
				}
				setChartStatus(`${t("compare")}…`);
				try {
					showActivityNotice(`${t("compare")}…`);
					const resolved = await resolveComparisonInput(input);
					const normalized = resolved.symbol;
					if (normalized === currentSymbol || comparisonSeries.some((item) => item.symbol === normalized)) {
						finishActivityNotice("");
						return;
					}
					const data = await fetchComparisonSeries(normalized);
					comparisonSeries.push({
						symbol: String(data.symbol || normalized),
						name: String(resolved.name || name || data.name || normalized),
						rows: data.rows,
						exchange_timezone: data.exchange_timezone,
						interval: data.interval,
						requestedLimit: data.requestedLimit,
						color: nextComparisonColor(),
						visible
					});
					document.getElementById("compareSymbolInput").value = "";
					closeCompareSearchResults();
					renderComparisons();
					saveWorkspacePreferences();
					finishActivityNotice(t("dataReady"));
				} catch (error) {
					setChartStatus(`${t("compare")} ${String(error?.message || error)}`);
					finishActivityNotice(`${t("compare")} ${t("dataFailed")}`, true);
				} finally {
					window.setTimeout(() => setChartStatus(""), 1200);
				}
			}
			function toggleComparison(symbol) {
				const item = comparisonSeries.find((series) => series.symbol === symbol);
				if (!item) return;
				item.visible = item.visible === false;
				renderComparisonLegend();
				drawComparisonLayer();
				refreshPercentAxis();
				saveWorkspacePreferences();
			}
			function removeComparison(symbol) {
				comparisonSeries = comparisonSeries.filter((item) => item.symbol !== symbol);
				renderComparisons();
				saveWorkspacePreferences();
			}
			async function refreshComparisonIntervals() {
				const interval = comparisonInterval();
				const neededLimit = interval === "minute" ? rangeFetchLimit() : Math.max(120, rangeFetchLimit());
				await Promise.all(comparisonSeries.filter((series) => series.interval !== interval || Number(series.requestedLimit || 0) < neededLimit).map(async (series) => {
					try {
						const data = await fetchComparisonSeries(series.symbol);
						if (!comparisonSeries.includes(series) || interval !== comparisonInterval()) return;
						series.rows = data.rows;
						series.interval = interval;
						series.exchange_timezone = data.exchange_timezone;
						series.requestedLimit = data.requestedLimit;
						renderComparisons();
					} catch (error) {
						setChartStatus(`${series.name || series.symbol}: ${String(error?.message || error)}`);
					}
				}));
			}
			function restoreComparisons() {
				const queued = comparisonRestores.splice(0, MAX_COMPARISONS);
				for (const item of queued) addComparison(item.symbol, item.name, item.visible).catch(console.warn);
			}
			function activeUserDrawings() {
				return userDrawings.filter((item) => item.symbol === currentSymbol);
			}
			function drawingLabel(drawing) {
				return drawing.name || t(`drawing${drawing.type[0].toUpperCase()}${drawing.type.slice(1)}`);
			}
			function clearUserDrawingVisuals() {
				try {
					kchart?.removeOverlay({ groupId: "userDrawings" });
				} catch {}
				const layer = document.getElementById("userDrawingLayer");
				if (layer) layer.innerHTML = "";
			}
			let analysisLevels = [];
			let customLevels = [];
			let levelPlaceMode = "";
			const MAX_CUSTOM_LEVELS = 60;
			const LEVEL_COLOR_SEQUENCE = [
				"danger",
				"success",
				"warning",
				"info"
			];
			const LEVEL_SWATCH_BG = {
				danger: "var(--danger)",
				success: "var(--success)",
				warning: "var(--warn)",
				info: "var(--info)"
			};
			function levelColorOf(value) {
				return LEVEL_SWATCH_BG[value] || "var(--info)";
			}
			function allowedLevelColor(value) {
				return LEVEL_COLOR_SEQUENCE.includes(String(value || "")) ? String(value) : "info";
			}
			function activeAutoLevels() {
				return analysisLevels.filter((item) => {
					if (!item || item.symbol !== currentSymbol) return false;
					const later = currentCandles.filter((row) => Number(row.time) > Number(item.time));
					if (item.side === "support") return !later.some((row) => Number(row.low) < Number(item.price));
					if (item.side === "resistance") return !later.some((row) => Number(row.high) > Number(item.price));
					return true;
				});
			}
			function activeCustomLevels() {
				return customLevels.filter((item) => item && item.symbol === currentSymbol);
			}
			function defaultAutoLabel(entry) {
				let label = `${String(entry.side || "support") === "resistance" ? "压力" : "支撑"} ${formatPrice(entry.price)}`;
				const touches = Number(entry.touches || 0);
				if (Number.isFinite(touches) && touches > 0) label += ` · 邻近${touches}根`;
				return label;
			}
			function normalizeCustomLevels(items) {
				return (Array.isArray(items) ? items : []).filter((item) => item && item.symbol && ["line", "marker"].includes(item.kind) && Number.isFinite(Number(item.price)) && Number(item.price) > 0).slice(0, MAX_CUSTOM_LEVELS).map((item) => ({
					id: String(item.id || `${item.kind}:${item.symbol}:${Date.now()}`),
					symbol: String(item.symbol),
					kind: item.kind === "line" ? "line" : "marker",
					price: Number(item.price),
					time: Number.isFinite(Number(item.time)) && Number(item.time) > 0 ? Number(item.time) : 0,
					name: String(item.name || "").slice(0, 24),
					label: String(item.label || item.name || "").slice(0, 60),
					note: String(item.note || "").slice(0, 64),
					color: allowedLevelColor(item.color)
				}));
			}
			function normalizeAutoLevels(items) {
				return (Array.isArray(items) ? items : []).filter((item) => item && item.symbol && Number.isFinite(Number(item.price)) && Number(item.price) > 0 && String(item.markerId || "")).slice(0, 80).map((item) => ({
					id: String(item.id || `${item.side}:${item.time}:${item.price}`),
					markerId: String(item.markerId || item.id || ""),
					symbol: String(item.symbol),
					kind: "auto",
					side: item.side === "resistance" ? "resistance" : "support",
					price: Number(item.price),
					time: Number.isFinite(Number(item.time)) && Number(item.time) > 0 ? Number(item.time) : 0,
					label: String(item.label || "").slice(0, 60),
					customLabel: Boolean(item.customLabel),
					touches: Math.max(0, Number(item.touches) || 0),
					color: allowedLevelColor(item.color),
					visible: Boolean(item.visible)
				}));
			}
			function levelDisplayLabel(entry) {
				if (entry.kind === "auto") return entry.customLabel && entry.label ? entry.label : defaultAutoLabel(entry);
				return entry.label || entry.name || formatPrice(entry.price);
			}
			function setDrawingCaptureActiveForLevels(active) {
				const layer = document.getElementById("drawingCaptureLayer");
				if (!layer) return;
				layer.classList.toggle("active", active);
				layer.style.display = active ? "block" : "";
				layer.style.pointerEvents = active ? "auto" : "";
			}
			function cancelLevelPlace() {
				if (!levelPlaceMode) return;
				levelPlaceMode = "";
				const hint = document.getElementById("levelPlaceHint");
				if (hint) hint.textContent = "";
				setDrawingCaptureActiveForLevels(false);
				setChartStatus("");
			}
			function toggleMarkerPlace() {
				if (!currentSymbol || currentCandles.length < 2) {
					setChartStatus(t("keyLevelsNeedData"));
					return;
				}
				levelPlaceMode = levelPlaceMode === "marker" ? "" : "marker";
				const hint = document.getElementById("levelPlaceHint");
				if (hint) hint.textContent = levelPlaceMode === "marker" ? t("levelMarkerHint") : "";
				setDrawingCaptureActiveForLevels(Boolean(levelPlaceMode));
				setChartStatus(levelPlaceMode === "marker" ? t("levelMarkerHint") : "");
			}
			function levelPayloadFromForm(candle) {
				const priceRaw = String(document.getElementById("levelPriceInput")?.value || "").trim();
				const fallback = candle ? Number(candle.close) : Number(currentCandles[currentCandles.length - 1]?.close);
				const price = priceRaw === "" ? fallback : Number(priceRaw);
				if (!Number.isFinite(price) || price <= 0) {
					setChartStatus(t("alertPrice"));
					return null;
				}
				return {
					price: Math.round(price * 100) / 100,
					name: String(document.getElementById("levelNameInput")?.value || "").trim().slice(0, 24),
					note: String(document.getElementById("levelNoteInput")?.value || "").trim().slice(0, 64),
					color: allowedLevelColor(document.getElementById("levelColorSelect")?.value)
				};
			}
			function addCustomLevelEntry(entry) {
				customLevels = [...customLevels.filter((item) => item.id !== entry.id), entry].slice(-60);
				renderLevelsPanel();
				drawLevelOverlays();
				saveWorkspacePreferences();
			}
			function addCustomLevelFromForm() {
				if (!currentSymbol || currentCandles.length < 2) {
					setChartStatus(t("keyLevelsNeedData"));
					return;
				}
				const payload = levelPayloadFromForm(null);
				if (!payload) return;
				const last = currentCandles[currentCandles.length - 1];
				addCustomLevelEntry({
					id: `${currentSymbol}:line:${Date.now()}`,
					symbol: currentSymbol,
					kind: "line",
					price: payload.price,
					time: Number(last.time),
					name: payload.name,
					note: payload.note,
					color: payload.color,
					label: payload.name || formatPrice(payload.price)
				});
				const priceInput = document.getElementById("levelPriceInput");
				if (priceInput) priceInput.value = "";
				const nameInput = document.getElementById("levelNameInput");
				if (nameInput) nameInput.value = "";
				const noteInput = document.getElementById("levelNoteInput");
				if (noteInput) noteInput.value = "";
				cancelLevelPlace();
				setChartStatus(t("levelLineAdded"));
				window.setTimeout(() => setChartStatus(""), 1e3);
			}
			function finishLevelAtCandle(candle) {
				if (!candle || levelPlaceMode !== "marker") return;
				const payload = levelPayloadFromForm(candle);
				if (!payload) return;
				addCustomLevelEntry({
					id: `${currentSymbol}:marker:${Date.now()}`,
					symbol: currentSymbol,
					kind: "marker",
					price: payload.price,
					time: Number(candle.time),
					name: payload.name,
					note: payload.note,
					color: payload.color,
					label: payload.name || t("levelMenu") || "标注"
				});
				const priceInput = document.getElementById("levelPriceInput");
				if (priceInput) priceInput.value = "";
				const nameInput = document.getElementById("levelNameInput");
				if (nameInput) nameInput.value = "";
				const noteInput = document.getElementById("levelNoteInput");
				if (noteInput) noteInput.value = "";
				cancelLevelPlace();
				setChartStatus(t("levelMarkerAdded"));
				window.setTimeout(() => setChartStatus(""), 1e3);
			}
			function deleteLevel(origin, id) {
				if (origin === "auto") analysisLevels = analysisLevels.filter((item) => !(item.id === id && item.symbol === currentSymbol));
				else customLevels = customLevels.filter((item) => !(item.id === id && item.symbol === currentSymbol));
				renderLevelsPanel();
				drawLevelOverlays();
				saveWorkspacePreferences();
				setChartStatus(t("levelRemoved"));
				window.setTimeout(() => setChartStatus(""), 800);
			}
			function moveAutoLevelToCustom(id) {
				const entry = analysisLevels.find((item) => item.id === id && item.symbol === currentSymbol);
				if (!entry) return;
				addCustomLevelEntry({
					id: `${currentSymbol}:marker:${Date.now()}`,
					symbol: entry.symbol,
					kind: "marker",
					price: entry.price,
					time: entry.time,
					name: entry.customLabel && entry.label ? entry.label : "",
					note: "",
					color: entry.color,
					label: entry.customLabel && entry.label ? entry.label : defaultAutoLabel(entry)
				});
				analysisLevels = analysisLevels.filter((item) => item.id !== id);
				renderLevelsPanel();
				drawLevelOverlays();
				saveWorkspacePreferences();
				setChartStatus(t("madeMine"));
				window.setTimeout(() => setChartStatus(""), 900);
			}
			function updateLevelValue(origin, id, field, value) {
				const entry = (origin === "auto" ? analysisLevels : customLevels).find((item) => item.id === id && item.symbol === currentSymbol);
				if (!entry) return;
				if (field === "price") {
					const price = Number(value);
					if (!Number.isFinite(price) || price <= 0) return;
					entry.price = Math.round(price * 100) / 100;
					if (origin === "auto" && !entry.customLabel) entry.label = defaultAutoLabel(entry);
				} else if (field === "name") {
					const text = String(value || "").trim().slice(0, 24);
					entry.name = text;
					if (origin === "auto") {
						entry.customLabel = Boolean(text);
						entry.label = text || defaultAutoLabel(entry);
					} else entry.label = text || formatPrice(entry.price);
				}
				renderLevelsPanel();
				drawLevelOverlays();
				saveWorkspacePreferences();
			}
			function cycleLevelColor(id) {
				const entry = customLevels.find((item) => item.id === id && item.symbol === currentSymbol);
				if (!entry) return;
				const index = LEVEL_COLOR_SEQUENCE.indexOf(entry.color);
				entry.color = LEVEL_COLOR_SEQUENCE[(index + 1) % LEVEL_COLOR_SEQUENCE.length];
				renderLevelsPanel();
				drawLevelOverlays();
				saveWorkspacePreferences();
			}
			function clearCurrentCustomLevels(silent = false) {
				customLevels = customLevels.filter((item) => item.symbol !== currentSymbol);
				renderLevelsPanel();
				drawLevelOverlays();
				saveWorkspacePreferences();
				if (!silent) {
					setChartStatus(t("levelsCleared"));
					window.setTimeout(() => setChartStatus(""), 900);
				}
			}
			function persistAnnotationRemoval(types) {
				if (!lastChartPayload || lastChartPayload.symbol !== currentSymbol) return;
				lastChartPayload = {
					...lastChartPayload,
					chartCommands: (lastChartPayload.chartCommands || []).filter((cmd) => !types.includes(cmd.type))
				};
				rememberWorkspaceTab(lastChartPayload);
				window.__DSH_KLINE_SAVE_VIEW__?.({
					...lastChartPayload,
					local_render: false,
					indicators_explicit: false
				});
			}
			function clearAnalysisAnnotations(silent = false) {
				keyLevelsRequestVersion += 1;
				keyLevelPlanAnalyzedRows = null;
				keyLevelPlanAnalyzedSignature = "";
				keyLevelPlanRequestedSignature = "";
				const hadAuto = analysisLevels.some((item) => item.symbol === currentSymbol) || lastMarks.length || lastLines.length || rangePickStart;
				clearRangePick();
				clearOverlays();
				lastMarks = [];
				lastLines = [];
				persistAnnotationRemoval(["TEXT_MARKER", "DRAW_TREND_LINE"]);
				if (hadAuto) analysisLevels = analysisLevels.filter((item) => item.symbol !== currentSymbol);
				saveWorkspacePreferences();
				drawLevelOverlays();
				renderLevelsPanel();
				if (!silent) {
					setChartStatus(t(hadAuto ? "clearMarksDone" : "clearMarksNone"));
					window.setTimeout(() => setChartStatus(""), 1500);
				}
			}
			let clearConfirmationScope = null;
			let clearConfirmationInventory = null;
			let clearingChart = false;
			function closeClearPopover() {
				document.getElementById("clearPopover")?.classList.remove("open");
				document.getElementById("clearBtn")?.setAttribute("aria-expanded", "false");
				clearConfirmationScope = null;
				clearConfirmationInventory = null;
			}
			function currentClearScope() {
				return `${currentSymbol}|${currentInterval}|${currentAdjust}|${currentRangeKey}`;
			}
			function chartClearInventory() {
				const state = captureChartContext(lastChartPayload?._live_chart_session || window.__DSH_KLINE_INITIAL_CHART_SESSION__);
				const ai = state.state === "ready" ? state.drawings.filter((item) => item.origin === "ai" && item.interval === currentInterval) : [];
				const legacyIds = [
					...userDrawings.filter((item) => item.symbol === currentSymbol).map((item) => `manual:${item.id}`),
					...customLevels.filter((item) => item.symbol === currentSymbol).map((item) => `custom:${item.id}`),
					...analysisLevels.filter((item) => item.symbol === currentSymbol).map((item) => `analysis:${item.id}`),
					...lastMarks.map((item, index) => `mark:${item.id || index}`),
					...lastLines.map((item, index) => `line:${item.id || index}`),
					...rangePickStart || currentSelection ? ["selection"] : [],
					...automaticNine.enabled ? ["automatic-nine-count"] : []
				].sort();
				const unplottedCandidates = analysisLevels.filter((item) => item.symbol === currentSymbol && !item.visible).length;
				return {
					ready: state.state === "ready",
					ai,
					legacyIds,
					unplottedCandidates,
					plottedOrMarked: ai.length + legacyIds.length - unplottedCandidates,
					total: ai.length + legacyIds.length
				};
			}
			function showClearConfirmation() {
				if (!currentSymbol || clearingChart) return;
				const inventory = chartClearInventory();
				clearConfirmationScope = currentClearScope();
				clearConfirmationInventory = {
					rows: currentCandles,
					total: inventory.total,
					aiIds: inventory.ai.map((item) => item.id).sort(),
					legacyIds: inventory.legacyIds
				};
				const text = document.getElementById("clearConfirmText");
				text.textContent = !inventory.ready ? t("clearNotReady") : inventory.total ? t("clearConfirmMessage").replace("{symbol}", currentName || currentSymbol).replace("{drawn}", String(inventory.plottedOrMarked)).replace("{candidates}", String(inventory.unplottedCandidates)) : t("clearNone");
				document.getElementById("confirmClearBtn").disabled = !inventory.ready || inventory.total === 0;
				document.getElementById("clearPopover").classList.add("open");
				document.getElementById("clearBtn").setAttribute("aria-expanded", "true");
			}
			async function waitForClearedDrawings(ids, previousRevision) {
				window.__DSH_KLINE_REPORT_CONTEXT__?.();
				for (let attempt = 0; attempt < 24; attempt++) {
					const state = captureChartContext(lastChartPayload?._live_chart_session || window.__DSH_KLINE_INITIAL_CHART_SESSION__);
					const observation = window.__DSH_KLINE_OBSERVATION__;
					if (state.state === "ready" && !state.drawings.some((item) => item.origin === "ai" && ids.includes(item.id)) && observation?.ok && observation.revision > previousRevision && observation.context_ref) return;
					await sleep(250);
				}
				throw new Error("图形已提交删除，但当前图尚未完成回读；请重新核对后再试。");
			}
			async function clearAiDrawingsGuarded(items) {
				if (!items.length) return;
				const binding = workbenchCurrentBinding();
				try {
					await workbenchApplyProposal({
						binding,
						edit: {
							kind: "all_drawings",
							action: "delete"
						}
					});
					await waitForClearedDrawings(items.map((item) => item.id), binding.expected_revision);
					return;
				} catch (error) {
					if (!["workbench_kind_not_selected", "invalid_workbench_request"].includes(error?.code)) throw error;
					const supported = new Set(Object.values(WORKBENCH_KINDS));
					if (items.some((item) => !supported.has(item.kind))) throw new Error("本地绘图服务需重启后才能清空全部图形；当前图未修改。");
				}
				let completed = 0;
				for (const item of items) try {
					const current = workbenchCurrentBinding();
					await workbenchApplyProposal({
						binding: current,
						edit: {
							kind: item.kind,
							action: "delete",
							object_id: item.id
						}
					});
					await waitForClearedDrawings([item.id], current.expected_revision);
					completed++;
				} catch (error) {
					if (completed) throw new Error(`已清空 ${completed}/${items.length} 项图形；其余未处理。请重新核对当前图。${String(error?.message || error)}`);
					throw error;
				}
			}
			async function clearCurrentChartAnnotations() {
				if (clearingChart || !clearConfirmationScope || clearConfirmationScope !== currentClearScope()) {
					closeClearPopover();
					return;
				}
				const inventory = chartClearInventory();
				if (!inventory.ready || clearConfirmationInventory?.rows !== currentCandles || clearConfirmationInventory?.total !== inventory.total || JSON.stringify(clearConfirmationInventory.aiIds) !== JSON.stringify(inventory.ai.map((item) => item.id).sort()) || JSON.stringify(clearConfirmationInventory.legacyIds) !== JSON.stringify(inventory.legacyIds)) {
					closeClearPopover();
					setChartStatus(t("clearChanged"));
					return;
				}
				if (!inventory.total) {
					closeClearPopover();
					return;
				}
				const scope = clearConfirmationScope;
				const confirmedLegacyIds = inventory.legacyIds;
				clearingChart = true;
				document.getElementById("confirmClearBtn").disabled = true;
				setChartStatus(t("clearInProgress"));
				try {
					await clearAiDrawingsGuarded(inventory.ai);
					if (scope !== currentClearScope()) throw new Error("图表已切换，清空已停止。");
					if (JSON.stringify(confirmedLegacyIds) !== JSON.stringify(chartClearInventory().legacyIds)) throw new Error(t("clearChanged"));
					clearAnalysisAnnotations(true);
					clearCurrentUserDrawings(true);
					cancelLevelPlace();
					clearCurrentCustomLevels(true);
					automaticNineSetEnabled(false);
					autoDrawingIds.clear();
					keyLevelPlanExpanded = false;
					renderKeyLevelPlan();
					workbenchState.selectedId = null;
					workbenchState.selectedParameters = null;
					workbenchState.anchors = [];
					workbenchInvalidate();
					renderDrawingWorkbench();
					patternClearPreview(true);
					patternRenderResults();
					patternMessage(workbenchCopy("已清除绘图。", "Drawings cleared."));
					workbenchStatus(workbenchCopy("已清除绘图。", "Drawings cleared."));
					closeClearPopover();
					setChartStatus(t("clearAllDone"));
					window.__DSH_KLINE_REPORT_CONTEXT__?.();
				} catch (error) {
					closeClearPopover();
					setChartStatus(String(error?.message || error));
				} finally {
					clearingChart = false;
					document.getElementById("confirmClearBtn").disabled = false;
				}
			}
			function syncAutoLevelsFromPayload(payload) {
				const structured = payload?.structuredContent || payload || {};
				const commands = Array.isArray(structured.chartCommands) ? structured.chartCommands : [];
				const symbol = String(structured.symbol || currentSymbol || "");
				if (!symbol) return;
				const next = commands.filter((cmd) => cmd?.type === "TEXT_MARKER" && cmd?.time && cmd?.price != null).slice(0, 80).map((cmd) => {
					const rawText = String(cmd.text || "");
					const isResistance = /压力/.test(rawText);
					const match = /(?:邻近(\d+)根|触及(\d+)次)/.exec(rawText);
					return {
						id: String(cmd.id || `${cmd.time}:${cmd.price}`),
						markerId: String(cmd.id || ""),
						symbol,
						kind: "auto",
						side: isResistance ? "resistance" : "support",
						price: Number(cmd.price),
						time: Number(cmd.time),
						label: rawText,
						customLabel: false,
						touches: match ? Number(match[1] || match[2]) : 0,
						color: isResistance ? "danger" : "success"
					};
				});
				analysisLevels = normalizeAutoLevels([...analysisLevels.filter((item) => item.symbol !== symbol), ...next]);
				lastMarks = lastMarks.filter((cmd) => cmd && cmd.type !== "TEXT_MARKER");
				persistAnnotationRemoval(["TEXT_MARKER"]);
				renderLevelsPanel();
				drawLevelOverlays();
				saveWorkspacePreferences();
			}
			function buildKeyLevelPlan() {
				const lastPrice = Number(currentCandles[currentCandles.length - 1]?.close);
				if (!Number.isFinite(lastPrice) || lastPrice <= 0) return [];
				const levels = activeAutoLevels().filter((entry) => Number.isFinite(Number(entry.price)) && Number(entry.price) > 0);
				if (!levels.length) return [];
				const supports = levels.filter((entry) => entry.side === "support" && entry.price < lastPrice).sort((a, b) => b.price - a.price);
				const resistances = levels.filter((entry) => entry.side === "resistance" && entry.price > lastPrice).sort((a, b) => a.price - b.price);
				const support = supports[0];
				const resistance = resistances[0];
				const nextResistance = resistance && resistances.find((entry) => entry.price > resistance.price * 1.005);
				return [
					support && {
						kind: "support",
						title: t("keyPlanSupport"),
						detail: t("keyPlanSupportDetail"),
						price: support.price,
						color: "success",
						name: t("keyPlanSupport")
					},
					resistance && {
						kind: "resistance",
						title: t("keyPlanResistance"),
						detail: t("keyPlanResistanceDetail"),
						price: resistance.price,
						color: "danger",
						name: t("keyPlanResistance")
					},
					nextResistance && {
						kind: "target",
						title: t("keyPlanTarget"),
						detail: t("keyPlanTargetDetail"),
						price: nextResistance.price,
						color: "info",
						name: t("keyPlanTarget")
					}
				].filter(Boolean);
			}
			function renderKeyLevelPlan() {
				const panel = document.getElementById("keyLevelPlan");
				const cards = document.getElementById("keyLevelPlanCards");
				if (!panel || !cards) return;
				if (keyLevelPlanSymbol !== currentSymbol) {
					keyLevelPlanExpanded = false;
					keyLevelPlanLoading = false;
					keyLevelPlanSymbol = currentSymbol;
				}
				const entries = buildKeyLevelPlan();
				panel.hidden = !keyLevelPlanExpanded;
				const title = document.getElementById("keyLevelPlanTitle");
				const note = document.getElementById("keyLevelPlanNote");
				if (title) title.textContent = t("keyLevelPlanTitle");
				if (note) {
					const last = currentCandles.at(-1);
					const windowSize = Math.min(currentCandles.length, 60);
					note.textContent = last ? `${windowSize} ${t("keyLevelBars")} · ${fmtDate(last.time)} · ${t("keyLevelPlanNote")}` : t("keyLevelPlanNote");
				}
				if (!entries.length) {
					cards.innerHTML = keyLevelPlanExpanded ? `<div class="level-empty">${escapeHtml(t(keyLevelPlanLoading ? "keyLevelsLoading" : "keyLevelsEmpty"))}</div>` : "";
					return;
				}
				cards.innerHTML = entries.map((entry) => {
					const drawn = activeCustomLevels().some((item) => item.kind === "line" && Math.abs(Number(item.price) - entry.price) < .005);
					return `<article class="key-level-card ${escapeHtml(entry.kind)}"><div class="key-level-card-main"><span class="key-level-card-title">${escapeHtml(entry.title)}</span><span class="key-level-card-detail">${escapeHtml(entry.detail)}</span></div><span class="key-level-card-price">${escapeHtml(formatPrice(entry.price))}</span><button class="btn key-level-card-action" type="button" data-key-plan-save="true" data-key-plan-price="${escapeHtml(String(entry.price))}" data-key-plan-name="${escapeHtml(entry.name)}" data-key-plan-color="${escapeHtml(entry.color)}" ${drawn ? "disabled" : ""}>${escapeHtml(t(drawn ? "keyPlanDrawn" : "keyPlanSave"))}</button></article>`;
				}).join("");
			}
			function saveKeyPlanLevel(button) {
				if (!currentSymbol || !button || !currentCandles.length) return;
				const price = Number(button.getAttribute("data-key-plan-price"));
				if (!Number.isFinite(price) || price <= 0) return;
				if (activeCustomLevels().some((item) => item.kind === "line" && Math.abs(Number(item.price) - price) < .005)) return;
				const name = String(button.getAttribute("data-key-plan-name") || "").slice(0, 24);
				const color = allowedLevelColor(button.getAttribute("data-key-plan-color"));
				const last = currentCandles[currentCandles.length - 1];
				addCustomLevelEntry({
					id: `${currentSymbol}:plan:${Date.now()}`,
					symbol: currentSymbol,
					kind: "line",
					price,
					time: Number(last.time),
					name,
					note: t("keyLevelPlanTitle"),
					color,
					label: name || formatPrice(price)
				});
				setChartStatus(t("keyPlanSaved"));
				window.setTimeout(() => setChartStatus(""), 1200);
			}
			function levelRowHtml(origin, entry) {
				const idAttr = escapeHtml(entry.id);
				const price = escapeHtml(String(Number(entry.price)));
				const name = escapeHtml(entry.kind === "auto" ? entry.customLabel && entry.label ? entry.label : defaultAutoLabel(entry) : entry.name || entry.label || "");
				const swatchColor = levelColorOf(entry.color);
				const swatch = origin === "custom" ? `<span class="level-swatch" data-level-swatch="true" title="${escapeHtml(t("levelMenuAria"))}: color" style="background:${swatchColor}"></span>` : `<span class="level-swatch" style="background:${swatchColor}"></span>`;
				const actions = origin === "auto" ? `<div class="level-item-actions"><button class="btn" type="button" data-level-mine="true">${escapeHtml(t("toMine"))}</button><button class="btn icon-btn" type="button" data-level-delete="true" aria-label="${escapeHtml(t("levelDelete"))}" title="${escapeHtml(t("levelDelete"))}">&times;</button></div>` : `<div class="level-item-actions"><button class="btn icon-btn" type="button" data-level-delete="true" aria-label="${escapeHtml(t("levelDelete"))}" title="${escapeHtml(t("levelDelete"))}">&times;</button></div>`;
				return `<div class="level-item" data-level-item="${escapeHtml(origin)}" data-level-id="${idAttr}">${swatch}<div class="level-fields"><input type="number" inputmode="decimal" step="0.01" min="0" data-level-input="price" value="${price}" aria-label="price" /><input type="text" maxlength="24" data-level-input="name" value="${name}" aria-label="name" /></div>${actions}</div>`;
			}
			function renderLevelsPanel() {
				if (!document.getElementById("levelPopover")) return;
				const customTitle = document.getElementById("customLevelTitle");
				if (customTitle) customTitle.textContent = t("customLevelTitle");
				const priceInput = document.getElementById("levelPriceInput");
				if (priceInput) priceInput.placeholder = t("levelPricePlaceholder");
				const nameInput = document.getElementById("levelNameInput");
				if (nameInput) nameInput.placeholder = t("levelNamePlaceholder");
				const noteInput = document.getElementById("levelNoteInput");
				if (noteInput) noteInput.placeholder = t("levelNotePlaceholder");
				const scopeNote = document.querySelector("#levelPopover .level-scope-note");
				if (scopeNote) scopeNote.textContent = t("levelScopeNote");
				const customList = document.getElementById("customLevelList");
				const custom = activeCustomLevels();
				if (customList) customList.innerHTML = custom.length ? custom.map((entry) => levelRowHtml("custom", entry)).join("") : `<div class="level-empty">${escapeHtml(t("emptyCustomLevels"))}</div>`;
				renderKeyLevelPlan();
				const colorSelect = document.getElementById("levelColorSelect");
				if (colorSelect && !colorSelect.value) colorSelect.value = "danger";
			}
			function levelMarkerCommand(entry, first, last) {
				const label = levelDisplayLabel(entry);
				if (entry.kind === "line") {
					const from = {
						time: Number(entry.time) || Number(first.time),
						price: entry.price
					};
					const to = {
						time: Number(last.time),
						price: entry.price
					};
					return {
						id: entry.id,
						type: "DRAW_TREND_LINE",
						text: label,
						label,
						color: entry.color,
						from,
						to
					};
				}
				return {
					id: entry.id,
					type: "TEXT_MARKER",
					text: label,
					label,
					color: entry.color,
					time: Number(entry.time) || Number(first.time),
					price: entry.price
				};
			}
			function drawLevelOverlays() {
				if (!kchart || !currentCandles.length) return;
				try {
					kchart.removeOverlay({ groupId: "levelMarks" });
				} catch {}
				const first = currentCandles[0];
				const last = currentCandles[currentCandles.length - 1];
				for (const entry of activeAutoLevels().filter((item) => item.visible)) {
					if (entry.markerId) try {
						kchart.removeOverlay({ id: entry.markerId });
					} catch {}
					try {
						const command = levelMarkerCommand(entry, first, last);
						kchart.createOverlay({
							name: "ftvTextMarker",
							groupId: "levelMarks",
							paneId: "candle_pane",
							lock: true,
							points: [{
								timestamp: Number(command.time) * 1e3,
								value: Number(command.price)
							}],
							extendData: {
								text: command.text,
								colorName: command.color
							},
							onClick: () => {
								levelPublish(command);
								return true;
							}
						});
					} catch (error) {
						console.warn("auto level overlay", error);
					}
				}
				for (const entry of activeCustomLevels()) try {
					const command = levelMarkerCommand(entry, first, last);
					if (entry.kind === "line") {
						const points = [{
							timestamp: Number(command.from.time) * 1e3,
							value: Number(command.from.price)
						}, {
							timestamp: Number(command.to.time) * 1e3,
							value: Number(command.to.price)
						}];
						kchart.createOverlay({
							name: "ftvTrendLine",
							id: `clvl:${entry.id}`,
							groupId: "levelMarks",
							paneId: "candle_pane",
							lock: true,
							points,
							extendData: {
								label: command.text,
								colorName: entry.color
							},
							onClick: () => {
								levelPublish(command);
								return true;
							}
						});
					} else kchart.createOverlay({
						name: "ftvTextMarker",
						id: `clvl:${entry.id}`,
						groupId: "levelMarks",
						paneId: "candle_pane",
						lock: true,
						points: [{
							timestamp: Number(command.time) * 1e3,
							value: Number(command.price)
						}],
						extendData: {
							text: command.text,
							colorName: entry.color
						},
						onClick: () => {
							levelPublish(command);
							return true;
						}
					});
				} catch (error) {
					console.warn("custom level overlay", error);
				}
			}
			function levelPublish(command) {
				publishSelection(markerSelection(command));
				const anchor = nearestCandle(Number(command.time || command.from?.time));
				if (anchor) drawSelectionHighlight(anchor);
			}
			function toggleLevelPopover() {
				const popover = document.getElementById("levelPopover");
				const button = document.getElementById("levelMenuBtn");
				if (!popover || !button) return;
				const open = !popover.classList.contains("open");
				if (open) closeDrawingWorkbench();
				popover.classList.toggle("open", open);
				button.setAttribute("aria-expanded", String(open));
				keyLevelPlanExpanded = open;
				if (open) {
					keyLevelPlanSymbol = currentSymbol;
					renderLevelsPanel();
					if (!keyLevelPlanCurrentSignature || keyLevelPlanAnalyzedSignature !== keyLevelPlanCurrentSignature) analyzeKeyLevels().catch(console.warn);
				} else {
					keyLevelsRequestVersion++;
					cancelLevelPlace();
					renderKeyLevelPlan();
				}
			}
			function bindLevelEvents() {
				document.getElementById("levelMenuBtn")?.addEventListener("click", (event) => {
					event.stopPropagation();
					toggleLevelPopover();
				});
				document.getElementById("levelPopover")?.addEventListener("click", (event) => event.stopPropagation());
				document.getElementById("addLevelBtn")?.addEventListener("click", () => addCustomLevelFromForm());
				document.getElementById("addLevelAtCandleBtn")?.addEventListener("click", () => toggleMarkerPlace());
				document.getElementById("reanalyzeLevelsBtn")?.addEventListener("click", () => analyzeKeyLevels().catch(console.warn));
				const popover = document.getElementById("levelPopover");
				if (!popover) return;
				popover.addEventListener("change", (event) => {
					const target = event.target;
					if (!(target instanceof Element)) return;
					const item = target.closest("[data-level-item]");
					const input = target.closest("[data-level-input]");
					if (item && input) {
						updateLevelValue(item.dataset.levelItem, item.dataset.levelId, input.dataset.levelInput, input.value);
						event.preventDefault();
					}
				});
				popover.addEventListener("click", (event) => {
					const target = event.target;
					if (!(target instanceof Element)) return;
					const item = target.closest("[data-level-item]");
					if (!item) return;
					if (target.closest("[data-level-delete]")) {
						deleteLevel(item.dataset.levelItem, item.dataset.levelId);
						event.preventDefault();
					} else if (target.closest("[data-level-mine]") && item.dataset.levelItem === "auto") {
						moveAutoLevelToCustom(item.dataset.levelId);
						event.preventDefault();
					} else if (target.closest("[data-level-swatch]") && item.dataset.levelItem === "custom") {
						cycleLevelColor(item.dataset.levelId);
						event.preventDefault();
					}
				});
			}
			function renderUserDrawings() {
				const list = document.getElementById("drawingList");
				if (!list) return;
				const drawings = activeUserDrawings();
				const legacy = document.querySelector(".workbench-legacy");
				if (legacy) legacy.hidden = drawings.length === 0;
				list.innerHTML = drawings.length ? drawings.map((item) => `<div class="drawing-item"><span class="drawing-item-main">${escapeHtml(drawingLabel(item))}</span><button class="btn icon-btn" type="button" data-remove-drawing-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(t("deleteLegacyShape"))}" title="${escapeHtml(t("deleteLegacyShape"))}">&times;</button></div>`).join("") : `<div class="alert-empty">${escapeHtml(t("drawingEmpty"))}</div>`;
				drawUserDrawings();
			}
			function drawUserDrawings() {
				clearUserDrawingVisuals();
				if (!kchart || !currentCandles.length) return;
				const layer = document.getElementById("userDrawingLayer");
				const lines = [];
				for (const drawing of activeUserDrawings()) {
					const points = drawing.points.map((point) => ({
						timestamp: Number(point.time) * 1e3,
						value: Number(point.price)
					}));
					try {
						if (drawing.type === "horizontal") {
							const converted = kchart.convertToPixel?.([points[0]], {
								paneId: "candle_pane",
								absolute: true
							});
							const pixel = Array.isArray(converted) ? converted[0] : converted;
							if (Number.isFinite(Number(pixel?.y))) lines.push(`<div class="user-horizontal-line" style="top:${Number(pixel.y)}px"><span>${escapeHtml(drawingLabel(drawing))} ${escapeHtml(formatPrice(drawing.points[0].price))}</span></div>`);
						} else {
							const overlayName = drawing.type === "trend" ? "ftvTrendLine" : drawing.type === "rect" ? "ftvUserRect" : "ftvFibonacci";
							kchart.createOverlay({
								name: overlayName,
								groupId: "userDrawings",
								paneId: "candle_pane",
								points,
								extendData: {
									label: drawingLabel(drawing),
									colorName: drawing.type === "fibonacci" ? "warning" : "info"
								}
							});
						}
					} catch (error) {
						console.warn("user drawing", error);
					}
				}
				if (layer) layer.innerHTML = lines.join("");
			}
			function setDrawingCaptureActive(active) {
				const layer = document.getElementById("drawingCaptureLayer");
				if (!layer) return;
				layer.classList.toggle("active", active);
				layer.style.display = active ? "block" : "";
				layer.style.pointerEvents = active ? "auto" : "";
			}
			function finishDrawing(candle) {
				if (!drawingMode || !candle) return;
				const point = {
					time: Number(candle.time),
					price: Number(candle.close)
				};
				if (!drawingDraft) {
					drawingDraft = point;
					if (drawingMode !== "horizontal") {
						setChartStatus(t("drawingHintTwo"));
						return;
					}
				}
				const name = String(document.getElementById("drawingNameInput")?.value || "").trim().slice(0, 32);
				const drawing = {
					id: `${currentSymbol}:${drawingMode}:${Date.now()}`,
					symbol: currentSymbol,
					type: drawingMode,
					name,
					points: drawingMode === "horizontal" ? [drawingDraft || point] : [drawingDraft, point]
				};
				userDrawings.push(drawing);
				userDrawings = userDrawings.slice(-48);
				drawingMode = "";
				drawingDraft = null;
				setDrawingCaptureActive(false);
				document.getElementById("drawingNameInput").value = "";
				renderUserDrawings();
				saveWorkspacePreferences();
				setChartStatus(t("drawingSaved"));
				window.setTimeout(() => setChartStatus(""), 1e3);
			}
			function removeUserDrawing(id) {
				userDrawings = userDrawings.filter((item) => item.id !== id);
				renderUserDrawings();
				renderDrawingWorkbench();
				saveWorkspacePreferences();
			}
			function clearCurrentUserDrawings(silent = false) {
				userDrawings = userDrawings.filter((item) => item.symbol !== currentSymbol);
				drawingMode = "";
				drawingDraft = null;
				setDrawingCaptureActive(false);
				renderUserDrawings();
				saveWorkspacePreferences();
				if (!silent) {
					setChartStatus(t("drawingCleared"));
					window.setTimeout(() => setChartStatus(""), 900);
				}
			}
			const workbenchState = {
				anchors: [],
				picking: false,
				replaceIndex: null,
				pending: null,
				selectedId: null,
				selectedParameters: null,
				busy: false,
				scope: null,
				mode: "drawing",
				candidate: null,
				candidateResults: null,
				previewSuppressed: false,
				autoSelected: false,
				indicatorType: null
			};
			let previewFocusBarSpace = null;
			let lastFocusedDrawing = null;
			const autoDrawingIds = /* @__PURE__ */ new Map();
			function autoDrawingKey(type) {
				return `${currentSymbol}|${currentInterval}|${type}`;
			}
			let workbenchEditTimer = null;
			function scheduleWorkbenchEdit() {
				window.clearTimeout(workbenchEditTimer);
				workbenchEditTimer = window.setTimeout(() => {
					const type = workbenchType(), count = WORKBENCH_ANCHORS[type];
					if (!WORKBENCH_KINDS[type] || workbenchState.picking) return;
					if (workbenchState.busy) {
						scheduleWorkbenchEdit();
						return;
					}
					if (count && type !== "horizontal" && workbenchState.anchors.length !== count) return;
					if (type === "horizontal" && !(Number(document.getElementById("workbenchPrice").value) > 0)) return;
					workbenchConfirm();
				}, 550);
			}
			const WORKBENCH_KINDS = {
				sma: "series_line",
				ema: "series_line",
				boll: "price_band",
				horizontal: "horizontal_line",
				trend: "trend_line",
				channel: "channel",
				rectangle: "rectangle",
				fibonacci: "fibonacci_retracement",
				abc: "labeled_polyline"
			};
			const WORKBENCH_COMMAND_TYPES = {
				sma: "DRAW_AGENT_SERIES_LINE",
				ema: "DRAW_AGENT_SERIES_LINE",
				boll: "DRAW_AGENT_PRICE_BAND",
				horizontal: "DRAW_HORIZONTAL_LINE",
				trend: "DRAW_AGENT_TREND_LINE",
				channel: "DRAW_AGENT_CHANNEL",
				rectangle: "DRAW_AGENT_RECTANGLE",
				fibonacci: "DRAW_AGENT_FIBONACCI",
				abc: "DRAW_AGENT_POLYLINE"
			};
			function existingAutoDrawingId(type) {
				const commands = lastChartPayload?.chartCommands || [];
				const remembered = autoDrawingIds.get(autoDrawingKey(type));
				if (commands.some((command) => command.id === remembered)) return remembered;
				return commands.find((command) => command.interval === currentInterval && command.type === WORKBENCH_COMMAND_TYPES[type] && command.create_request_id?.startsWith("workbench-draw-") && (!["sma", "ema"].includes(type) || command.source?.kind === type))?.id || null;
			}
			const WORKBENCH_ANCHORS = {
				horizontal: 1,
				trend: 2,
				channel: 3,
				rectangle: 2,
				fibonacci: 2,
				abc: 3
			};
			function workbenchType() {
				return workbenchState.mode === "indicator" ? workbenchState.indicatorType || "sma" : document.getElementById("workbenchType")?.value || "horizontal";
			}
			function automaticDrawingRequest(type, { scope = "current", bars = 240, anchorTimes = null, displayBars = 30 } = {}) {
				if ([
					"horizontal",
					"trend",
					"fibonacci",
					"abc"
				].includes(type)) return {
					function: "recent_drawing_candidates",
					parameters: {
						drawing_type: type,
						lookback_bars: 120,
						max_candidates: 5
					}
				};
				if (type === "channel") return {
					function: "channel_candidates",
					parameters: {
						scope,
						closed_daily_only: true
					}
				};
				if (type === "rectangle") return {
					function: "range_candidates",
					parameters: { closed_daily_only: true }
				};
				if (type.startsWith("pattern_")) return {
					function: "price_pattern_candidates",
					parameters: {
						lookback_bars: bars,
						max_candidates: 5,
						...anchorTimes ? { anchor_times: anchorTimes } : {},
						pattern_types: [type.slice(8)]
					}
				};
				if (type === "nine_count") return {
					function: "nine_count",
					parameters: { display_bars: displayBars }
				};
				throw new Error("该工具没有自动分析流程。");
			}
			function workbenchStatus(message) {
				const node = document.getElementById("workbenchStatus");
				if (node) node.textContent = message;
			}
			function candidateCard(button, title, meta) {
				const name = document.createElement("span");
				name.className = "candidate-title";
				name.textContent = title;
				const detail = document.createElement("span");
				detail.className = "candidate-meta";
				detail.textContent = meta;
				button.replaceChildren(name, detail);
				button.title = `${title} · ${meta}`;
			}
			function workbenchCopy(zh, en) {
				return viewLanguage === "en" ? en : zh;
			}
			function workbenchInvalidate(showPreview = true) {
				workbenchState.pending = null;
				workbenchState.autoSelected = false;
				workbenchState.previewSuppressed = !showPreview;
			}
			function clearWorkbenchCandidate() {
				workbenchState.candidate = null;
				workbenchState.candidateResults = null;
				const list = document.getElementById("workbenchCandidateList");
				if (list) {
					list.replaceChildren();
					list.hidden = true;
				}
			}
			function workbenchAnchorLabel(index) {
				return workbenchType() === "abc" ? "ABC"[index] : (viewLanguage === "en" ? [
					"Start",
					"End",
					"Parallel"
				] : [
					"起点",
					"终点",
					"平行点"
				])[index];
			}
			function workbenchPickInstruction() {
				const type = workbenchType(), count = WORKBENCH_ANCHORS[type] || 0;
				if (!count) return "";
				const next = workbenchAnchorLabel(workbenchState.replaceIndex ?? Math.min(workbenchState.anchors.length, count - 1));
				return viewLanguage === "en" ? `Select ${next} on the chart (${Math.min(workbenchState.anchors.length, count)}/${count})${type === "channel" && workbenchState.anchors.length === 2 ? "; parallel anchor between start and end" : ""}` : `在图上点${next}（${Math.min(workbenchState.anchors.length, count)}/${count}）${type === "channel" && workbenchState.anchors.length === 2 ? "，平行点位于起点和终点之间" : ""}`;
			}
			function syncWorkbenchPickUi() {
				const type = workbenchType();
				WORKBENCH_ANCHORS[type];
				const hint = document.getElementById("toolbarHint");
				if (hint) hint.textContent = document.getElementById("drawingWorkbench")?.classList.contains("open") && workbenchState.picking ? workbenchPickInstruction() : t("toolbarHint");
			}
			function renderWorkbenchAnchors() {
				const node = document.getElementById("workbenchAnchors");
				if (!node) return;
				node.replaceChildren();
				const horizontal = workbenchType() === "horizontal";
				if (WORKBENCH_ANCHORS[workbenchType()]) {
					const progress = document.createElement("strong");
					progress.textContent = `${workbenchCopy("当前选点", "Selected anchors")} · ${workbenchState.anchors.length}/${WORKBENCH_ANCHORS[workbenchType()]}`;
					node.append(progress);
				}
				for (let index = 0; index < workbenchState.anchors.length; index++) {
					const anchor = workbenchState.anchors[index];
					const entry = document.createElement("div");
					entry.className = "workbench-anchor-entry";
					const label = document.createElement(horizontal ? "span" : "label");
					label.className = "workbench-field";
					label.append(document.createTextNode(`${workbenchAnchorLabel(index)} · ${anchor ? fmtCandleTimestamp({ time: anchor.time }) : workbenchCopy("待点选", "Pending")}`));
					if (!horizontal) {
						const input = document.createElement("input");
						input.type = "number";
						input.step = "any";
						input.min = "0.000001";
						input.placeholder = workbenchCopy("先在图上选 K 线", "Select a candle first");
						input.disabled = !anchor;
						input.value = anchor?.price ?? "";
						input.addEventListener("input", () => {
							if (!workbenchState.anchors[index]) return;
							workbenchState.anchors[index].price = Number(input.value);
							clearWorkbenchCandidate();
							workbenchInvalidate(false);
							scheduleWorkbenchEdit();
						});
						label.append(input);
					}
					entry.append(label);
					const replace = document.createElement("button");
					replace.type = "button";
					replace.className = "btn";
					replace.textContent = `${workbenchCopy("改", "Change ")}${workbenchAnchorLabel(index)}`;
					replace.addEventListener("click", () => beginWorkbenchReplace(index));
					entry.append(replace);
					node.append(entry);
				}
				syncWorkbenchPickUi();
			}
			function setWorkbenchType(type, preserve = false) {
				if (!WORKBENCH_KINDS[type]) return;
				document.getElementById("drawingWorkbench").classList.toggle("horizontal-mode", type === "horizontal");
				document.querySelector(".workbench-main-grid").classList.toggle("no-fields", ![
					"horizontal",
					"sma",
					"ema",
					"boll"
				].includes(type));
				if ([
					"sma",
					"ema",
					"boll"
				].includes(type) && workbenchState.mode === "indicator") workbenchState.indicatorType = type;
				else document.getElementById("workbenchType").value = type;
				document.getElementById("workbenchPeriodField").hidden = ![
					"sma",
					"ema",
					"boll"
				].includes(type);
				document.getElementById("workbenchDeviationField").hidden = type !== "boll";
				document.getElementById("workbenchPriceField").hidden = type !== "horizontal";
				document.getElementById("workbenchRatiosField").hidden = type !== "fibonacci";
				document.getElementById("workbenchMidlineField").hidden = type !== "channel";
				document.getElementById("workbenchFillField").hidden = type !== "rectangle";
				document.getElementById("workbenchPick").hidden = !WORKBENCH_ANCHORS[type];
				document.getElementById("workbenchPick").textContent = workbenchCopy("手动选点", "Pick anchors manually");
				const candidateButton = document.getElementById("workbenchCandidateBtn");
				candidateButton.hidden = ![
					"horizontal",
					"trend",
					"channel",
					"rectangle",
					"fibonacci",
					"abc"
				].includes(type);
				candidateButton.textContent = workbenchCopy("绘图", "Draw");
				if (!preserve) {
					workbenchState.anchors = [];
					workbenchState.selectedId = null;
					workbenchState.selectedParameters = null;
					workbenchState.picking = false;
					workbenchState.replaceIndex = null;
					clearWorkbenchCandidate();
					setDrawingCaptureActive(false);
					document.getElementById("drawingWorkbench").classList.remove("manual-editing");
				}
				workbenchInvalidate();
				renderWorkbenchAnchors();
				renderDrawingWorkbench();
			}
			function beginWorkbenchPick() {
				const type = workbenchType();
				if (!WORKBENCH_ANCHORS[type]) return;
				if (!currentCandles.length) {
					workbenchStatus("请先打开 K 线图。");
					return;
				}
				drawingMode = "";
				drawingDraft = null;
				workbenchState.anchors = [];
				workbenchState.replaceIndex = null;
				clearWorkbenchCandidate();
				workbenchState.picking = true;
				document.getElementById("drawingWorkbench").classList.add("manual-editing");
				workbenchInvalidate();
				renderWorkbenchAnchors();
				setDrawingCaptureActive(true);
				workbenchStatus(workbenchPickInstruction());
			}
			function beginWorkbenchReplace(index) {
				if (!WORKBENCH_ANCHORS[workbenchType()] || !workbenchState.anchors[index]) return;
				workbenchState.replaceIndex = index;
				workbenchState.picking = true;
				clearWorkbenchCandidate();
				document.getElementById("drawingWorkbench").classList.add("manual-editing");
				workbenchInvalidate();
				setDrawingCaptureActive(true);
				workbenchStatus(workbenchPickInstruction());
			}
			function workbenchPoint(candle) {
				if (!workbenchState.picking || !candle) return;
				const type = workbenchType(), count = WORKBENCH_ANCHORS[type] || 0;
				if (!count) return;
				const point = {
					time: Number(candle.time),
					price: Number(candle.close)
				};
				const replacing = workbenchState.replaceIndex;
				const next = workbenchState.anchors.slice();
				if (next.some((item, index) => index !== replacing && item.time === point.time)) {
					workbenchStatus("请点另一根 K 线。");
					return;
				}
				if (replacing === null) next.push(point);
				else next[replacing] = point;
				if (next.length >= 2 && next[1].time <= next[0].time) {
					workbenchStatus("终点应在起点右侧，请重选该点。");
					return;
				}
				if (type === "channel" && next.length === 3 && (next[2].time <= next[0].time || next[2].time >= next[1].time)) {
					workbenchStatus("平行点请选在起点和终点之间的 K 线上。");
					return;
				}
				workbenchState.anchors = next;
				workbenchState.replaceIndex = null;
				clearWorkbenchCandidate();
				if (type === "horizontal") document.getElementById("workbenchPrice").value = String(point.price);
				workbenchInvalidate();
				renderWorkbenchAnchors();
				if (workbenchState.anchors.length >= count) {
					workbenchState.picking = false;
					setDrawingCaptureActive(false);
					syncWorkbenchPickUi();
					workbenchStatus("选点完成，正在绘图…");
					queueMicrotask(() => {
						workbenchConfirm();
					});
				} else workbenchStatus(workbenchPickInstruction());
			}
			async function findWorkbenchCandidates(scope = "current", preferredIndex = 0) {
				const type = workbenchType();
				if (![
					"horizontal",
					"trend",
					"channel",
					"rectangle",
					"fibonacci",
					"abc"
				].includes(type) || workbenchState.busy) return;
				workbenchState.busy = true;
				clearWorkbenchCandidate();
				workbenchInvalidate();
				const button = document.getElementById("workbenchCandidateBtn");
				button.disabled = true;
				workbenchStatus(workbenchCopy("正在查找当前图的候选…", "Finding candidates for this chart…"));
				try {
					const binding = workbenchCurrentBinding();
					const recent = !["channel", "rectangle"].includes(type);
					const result = await workbenchTool("workbench_run_chart_function", {
						...binding,
						...automaticDrawingRequest(type, { scope })
					});
					if (workbenchType() !== type || workbenchState.mode !== "drawing") return;
					if (JSON.stringify(binding) !== JSON.stringify(workbenchCurrentBinding())) throw new Error("图表数据已变化，请重新查找候选。");
					const candidates = result.summary?.candidates || [];
					const list = document.getElementById("workbenchCandidateList");
					list.hidden = false;
					workbenchState.candidateResults = {
						binding,
						dataKey: workbenchDataKey(),
						ref: result.result_ref,
						candidates,
						type,
						scope
					};
					if (!candidates.length) {
						list.textContent = type === "abc" ? workbenchCopy("近期没有完成的 ABC 三段修正候选；可手动选点。", "No completed three-leg ABC candidate was found recently. You can pick anchors manually.") : scope === "historical" ? workbenchCopy("历史区间也没有符合规则的通道，可手动选点。", "No historical channel meets the rules. You can select anchors manually.") : workbenchCopy("当前区间没有符合规则的候选，可手动选点。", "No candidate meets the rules for the current range. You can select anchors manually.");
						if (type === "channel" && scope === "current") {
							const historyButton = document.createElement("button");
							historyButton.type = "button";
							historyButton.className = "btn";
							historyButton.textContent = workbenchCopy("查看历史候选", "View historical candidates");
							historyButton.title = workbenchCopy("历史候选不代表当前走势仍在通道内", "A historical candidate may no longer fit the current price action");
							historyButton.addEventListener("click", () => {
								findWorkbenchCandidates("historical");
							});
							list.append(historyButton);
						}
						workbenchStatus("");
						return;
					}
					const caption = document.createElement("span");
					caption.className = "candidate-heading";
					caption.textContent = type === "abc" ? workbenchCopy("ABC 候选", "ABC candidates") : scope === "historical" ? workbenchCopy("历史候选", "Historical candidates") : workbenchCopy("近期候选", "Recent candidates");
					list.append(caption);
					candidates.forEach((candidate, index) => {
						const button = document.createElement("button");
						button.type = "button";
						button.className = "btn";
						const dates = candidate.anchors?.map((a) => fmtCandleTimestamp({ time: a.time }).slice(5)).join(" → ");
						candidateCard(button, type === "abc" ? `${index + 1}. ${candidate.side === "abc_down" ? workbenchCopy("向下 ABC", "Downward ABC") : workbenchCopy("向上 ABC", "Upward ABC")}` : recent ? `${index + 1}. ${candidate.side === "high" ? workbenchCopy("高点", "High") : candidate.side === "low" ? workbenchCopy("低点", "Low") : workbenchCopy("拐点", "Pivot")}${type === "horizontal" ? ` · ${formatPrice(candidate.anchors[0].price)}` : ""}` : type === "channel" ? `${index + 1}. ${candidate.direction === "ascending" ? workbenchCopy("上升通道", "Rising channel") : workbenchCopy("下降通道", "Falling channel")}` : `${index + 1}. ${workbenchCopy("平台", "Platform")} · ${formatPrice(candidate.lower_price)}–${formatPrice(candidate.upper_price)}`, recent ? dates : type === "channel" ? `${workbenchCopy("宽度", "Width")} ${formatPrice(candidate.width)}` : `${candidate.bar_count} ${workbenchCopy("根日线", "daily bars")}`);
						button.addEventListener("click", () => selectWorkbenchCandidate(index));
						list.append(button);
					});
					selectWorkbenchCandidate(automaticCandidateIndex(candidates, preferredIndex));
				} catch (error) {
					workbenchStatus(error?.code === "workbench_function_not_selected" ? "当前绘图服务尚未加载候选功能，请重新启动本地插件后重试。" : String(error?.message || error));
				} finally {
					workbenchState.busy = false;
					button.disabled = false;
				}
			}
			function selectWorkbenchCandidate(index) {
				const result = workbenchState.candidateResults;
				if (!result || result.type !== workbenchType() || !result.candidates[index]) return;
				if (!workbenchBindingMatches(result.binding, result.dataKey)) {
					findWorkbenchCandidates(result.scope, index);
					return;
				}
				const entry = result.candidates[index];
				const anchors = [
					"horizontal",
					"trend",
					"fibonacci",
					"abc"
				].includes(result.type) ? entry.anchors : result.type === "channel" ? [
					entry.anchors?.from,
					entry.anchors?.to,
					entry.anchors?.parallel
				] : [{
					time: entry.start_time,
					price: entry.upper_price
				}, {
					time: entry.end_time,
					price: entry.lower_price
				}];
				if (anchors.some((anchor) => !anchor || !Number.isFinite(Number(anchor.time)) || !Number.isFinite(Number(anchor.price)))) {
					workbenchStatus("候选锚点不完整，请重新计算。");
					return;
				}
				workbenchState.anchors = anchors.map((anchor) => ({
					time: Number(anchor.time),
					price: Number(anchor.price)
				}));
				workbenchState.selectedId = existingAutoDrawingId(result.type);
				workbenchState.selectedParameters = null;
				workbenchState.candidate = {
					ref: result.ref,
					number: index + 1,
					binding: result.binding,
					dataKey: result.dataKey,
					type: result.type
				};
				if (result.type === "horizontal") document.getElementById("workbenchPrice").value = String(anchors[0].price);
				workbenchState.picking = false;
				workbenchState.replaceIndex = null;
				setDrawingCaptureActive(false);
				document.getElementById("drawingWorkbench").classList.remove("manual-editing");
				workbenchInvalidate(false);
				renderWorkbenchAnchors();
				renderDrawingWorkbench();
				workbenchState.autoSelected = true;
				document.querySelectorAll("#workbenchCandidateList > button").forEach((button, number) => {
					button.classList.toggle("selected", number === index);
					button.setAttribute("aria-pressed", String(number === index));
				});
				workbenchStatus(workbenchCopy("正在显示所选图形…", "Displaying the selected drawing…"));
				queueMicrotask(() => {
					if (workbenchState.mode === "drawing" && workbenchType() === result.type && workbenchState.candidateResults === result) workbenchConfirm();
				});
			}
			function activeAutoPreviewTimes() {
				const type = workbenchType();
				if (type.startsWith("pattern_") && patternState.mode === "price" && patternState.selected && patternBindingValid()) {
					const selected = patternState.selected.value;
					return selected.type === "platform" ? [
						selected.box?.start_time,
						selected.box?.end_time,
						selected.confirmed_at,
						selected.invalidated_at
					].filter(Boolean) : selected.anchors?.map((anchor) => anchor.time);
				}
				if (type === "abc" && workbenchState.autoSelected && workbenchState.anchors.length === 3) return workbenchState.anchors.map((anchor) => anchor.time);
				return null;
			}
			function focusAutoPreview(times, { adjustZoom = true } = {}) {
				if (!kchart || !Array.isArray(times) || !times.length) return false;
				const chart = document.getElementById("klineChart");
				const width = Number(chart?.clientWidth) || 0;
				if (width < MIN_CHART_RENDER_WIDTH) return false;
				const indexes = times.map((time) => currentCandles.findIndex((row) => Number(row.time) === Number(time)));
				if (indexes.some((index) => index < 0)) return false;
				const first = Math.min(...indexes), last = Math.max(...indexes);
				const center = currentCandles[Math.round((first + last) / 2)];
				try {
					if (adjustZoom) {
						const barSpace = Math.max(4, Math.min(38, Math.floor((width - 140) / (last - first + 16))));
						kchart.setBarSpace?.(barSpace);
					}
					kchart.scrollToTimestamp?.(Number(center.time) * 1e3);
					kchart.scrollByDistance?.(-Math.max(120, (width - 100) / 2));
					if (times.length > 1) lastFocusedDrawing = {
						symbol: currentSymbol,
						interval: currentInterval,
						times: [...times]
					};
					previewFocusBarSpace = Number(kchart.getBarSpace?.()) || null;
					scheduleChartOverlayRender();
					return true;
				} catch {
					return false;
				}
			}
			function maintainAutoPreviewFocus() {
				const times = activeAutoPreviewTimes();
				if (!times) {
					previewFocusBarSpace = null;
					return;
				}
				const current = Number(kchart?.getBarSpace?.());
				if (!Number.isFinite(current) || current <= 0) return;
				if (previewFocusBarSpace != null && Math.abs(current - previewFocusBarSpace) > .01) focusAutoPreview(times, { adjustZoom: false });
				previewFocusBarSpace = Number(kchart?.getBarSpace?.()) || current;
			}
			function workbenchCurrentBinding() {
				const observation = window.__DSH_KLINE_OBSERVATION__;
				const state = captureChartContext(lastChartPayload?._live_chart_session || window.__DSH_KLINE_INITIAL_CHART_SESSION__);
				if (!observation?.ok || !observation.context_ref || !Number.isSafeInteger(observation.revision) || state.state !== "ready" || !state.source_chart_session || !currentSymbol || !currentCandles.length) throw new Error(workbenchCopy("当前图尚未完成来源核对，请稍候或点击“重新核对当前图”。", "The chart source is still being checked. Wait or choose Recheck current chart."));
				if (observation.source_status?.phase !== "aligned" || typeof window.__DSH_KLINE_SOURCE_KEY__ === "function" && observation.observed_source_key !== window.__DSH_KLINE_SOURCE_KEY__(state)) {
					window.__DSH_KLINE_REPORT_CONTEXT__?.();
					throw new Error(workbenchCopy("当前图已变化，正在重新核对；请稍候再试。若持续未就绪，请点击“重新核对当前图”。", "The chart changed and is being rechecked. If it stays unavailable, choose Recheck current chart."));
				}
				return {
					context_ref: observation.context_ref,
					expected_revision: observation.revision,
					chart_session: state.source_chart_session,
					symbol: currentSymbol
				};
			}
			function workbenchDataKey() {
				if (typeof window.__DSH_KLINE_SOURCE_KEY__ !== "function") return null;
				try {
					const state = captureChartContext(lastChartPayload?._live_chart_session || window.__DSH_KLINE_INITIAL_CHART_SESSION__);
					const contextRef = window.__DSH_KLINE_OBSERVATION__?.context_ref;
					if (!contextRef || state.state !== "ready" || !state.source_chart_session || !currentSymbol) return null;
					return JSON.stringify([
						contextRef,
						state.source_chart_session,
						currentSymbol,
						window.__DSH_KLINE_SOURCE_KEY__(state)
					]);
				} catch {
					return null;
				}
			}
			function workbenchBindingMatches(binding, dataKey) {
				if (dataKey != null) return dataKey === workbenchDataKey();
				try {
					return JSON.stringify(binding) === JSON.stringify(workbenchCurrentBinding());
				} catch {
					return false;
				}
			}
			async function workbenchTool(name, args) {
				const response = await callTool(name, args);
				const result = response?.structuredContent || response;
				if (!result?.ok) {
					const error = new Error(result?.message || result?.error || "操作失败");
					error.code = result?.error;
					throw error;
				}
				return result;
			}
			function workbenchInputs() {
				const type = workbenchType(), name = document.getElementById("workbenchName").value.trim();
				const color = document.getElementById("workbenchColor").value;
				const anchors = workbenchState.anchors.map((p) => ({
					time: p.time,
					price: Number(p.price)
				}));
				if (anchors.some((p) => !Number.isFinite(p.price) || p.price <= 0)) throw new Error("锚点价格必须大于 0。");
				if (type !== "horizontal" && WORKBENCH_ANCHORS[type] && anchors.length !== WORKBENCH_ANCHORS[type]) throw new Error(`还需在图上点选 ${WORKBENCH_ANCHORS[type] - anchors.length} 根 K 线。`);
				if (anchors.length > 1 && anchors.some((p, i) => i && (type !== "channel" || i !== 2) && p.time <= anchors[i - 1].time)) throw new Error("请按时间从早到晚点选，不能自动重新排序锚点。");
				if (type === "channel" && anchors.length === 3 && (anchors[2].time < anchors[0].time || anchors[2].time > anchors[1].time)) throw new Error("通道平行点时间需位于起点和终点之间。");
				const period = Number(document.getElementById("workbenchPeriod").value);
				if ([
					"sma",
					"ema",
					"boll"
				].includes(type) && (!Number.isInteger(period) || period < 2 || period > 200)) throw new Error("周期需为 2–200 的整数。");
				const deviation = Number(document.getElementById("workbenchDeviation").value);
				if (type === "boll" && (!Number.isFinite(deviation) || deviation <= 0 || deviation > 5)) throw new Error("BOLL 标准差倍数需大于 0 且不超过 5。");
				const price = type === "horizontal" ? Number(document.getElementById("workbenchPrice").value || anchors[0]?.price) : null;
				if (type === "horizontal" && (!Number.isFinite(price) || price <= 0)) throw new Error("水平线价位必须大于 0。");
				let ratios = null;
				if (type === "fibonacci") {
					ratios = document.getElementById("workbenchRatios").value.split(",").map((part) => Number(part.trim()));
					if (!ratios.length || ratios.length > 16 || ratios.some((ratio, index) => !Number.isFinite(ratio) || ratio < 0 || ratio > 1 || index && ratio <= ratios[index - 1])) throw new Error("回撤比例需是 0–1 之间递增、不重复的 1–16 个数值。");
				}
				return {
					type,
					name,
					color,
					anchors,
					period,
					deviation,
					price,
					ratios,
					showMidline: document.getElementById("workbenchMidline").value === "yes",
					showFill: document.getElementById("workbenchFill").value === "yes"
				};
			}
			function workbenchParameterSignature(input) {
				const type = input.type;
				return JSON.stringify({
					type,
					period: [
						"sma",
						"ema",
						"boll"
					].includes(type) ? input.period : null,
					deviation: type === "boll" ? input.deviation : null,
					anchors: [
						"trend",
						"channel",
						"rectangle",
						"fibonacci"
					].includes(type) ? input.anchors : null,
					ratios: type === "fibonacci" ? input.ratios : null,
					showMidline: type === "channel" ? input.showMidline : null,
					showFill: type === "rectangle" ? input.showFill : null
				});
			}
			async function workbenchProposal(action) {
				const binding = workbenchCurrentBinding(), input = workbenchInputs();
				const kind = WORKBENCH_KINDS[input.type];
				let ref = null, refKey = null, direct = {}, preview = "";
				if ([
					"sma",
					"ema",
					"boll"
				].includes(input.type)) {
					const parameters = input.type === "boll" ? {
						timeperiod: input.period,
						nbdevup: input.deviation,
						nbdevdn: input.deviation,
						matype: 0
					} : { timeperiod: input.period };
					const result = await workbenchTool("workbench_run_ta", {
						...binding,
						name: input.type === "boll" ? "BBANDS" : input.type.toUpperCase(),
						parameters
					});
					if (!result.selectable_render_targets?.some((target) => target.kind === kind)) throw new Error("当前数据没有可绘制的有限数值，请调整周期或范围。");
					ref = result.result_ref;
					refKey = "ta_result_ref";
					const names = input.type === "boll" ? [
						"upperband",
						"middleband",
						"lowerband"
					] : ["real"];
					const latest = names.map((name) => {
						const value = result.summary?.[name]?.latest?.value;
						return Number.isFinite(value) ? `${name} ${Number(value).toFixed(2)}` : `${name} 无有效值`;
					});
					const valid = result.summary?.[names[0]]?.valid_count;
					preview = `${input.type.toUpperCase()}(${input.period})：${latest.join(" / ")}；有效 ${valid ?? "?"}/${result.loaded_bars ?? currentCandles.length} 根。`;
				} else if (workbenchState.candidate) {
					const chosen = workbenchState.candidate;
					if (chosen.type !== input.type || !workbenchBindingMatches(chosen.binding, chosen.dataKey)) throw new Error("候选与当前图不匹配，请重新查找；已选坐标不会自动作为手动图形保存。");
					ref = chosen.ref;
					refKey = "candidate_result_ref";
					preview = `候选 ${chosen.number} 已选定。`;
				} else if ([
					"channel",
					"rectangle",
					"fibonacci",
					"abc"
				].includes(input.type)) {
					const [a, b, c] = input.anchors;
					const parameters = input.type === "channel" ? {
						start_time: String(a.time),
						start_price: a.price,
						end_time: String(b.time),
						end_price: b.price,
						parallel_time: String(c.time),
						parallel_price: c.price
					} : input.type === "rectangle" ? {
						start_time: String(a.time),
						end_time: String(b.time),
						lower_price: Math.min(a.price, b.price),
						upper_price: Math.max(a.price, b.price)
					} : input.type === "fibonacci" ? {
						start_time: String(a.time),
						start_price: a.price,
						end_time: String(b.time),
						end_price: b.price,
						ratios: input.ratios
					} : { points: input.anchors.map((p, index) => ({
						label: "ABC"[index],
						time: String(p.time),
						price: p.price
					})) };
					const functionName = {
						channel: "parallel_channel",
						rectangle: "range_box",
						fibonacci: "fibonacci_retracement",
						abc: "labeled_polyline"
					}[input.type];
					ref = (await workbenchTool("workbench_run_chart_function", {
						...binding,
						function: functionName,
						parameters
					})).result_ref;
					refKey = "result_ref";
					preview = `${input.anchors.length} 个手动选定锚点。`;
				} else if (input.type === "trend") {
					const [a, b] = input.anchors;
					direct = {
						start_time: String(a.time),
						start_price: a.price,
						end_time: String(b.time),
						end_price: b.price
					};
				} else if (input.type === "horizontal") direct = { price: input.price };
				if (input.type === "trend") preview = "2 个手动选定锚点。";
				if (input.type === "horizontal") preview = `水平价位 ${input.price.toFixed(2)}。`;
				return {
					binding,
					input,
					preview,
					edit: {
						kind,
						action,
						...workbenchState.selectedId ? { object_id: workbenchState.selectedId } : {},
						name: input.name,
						color: input.color,
						...direct,
						...ref ? { [refKey]: ref } : {},
						...workbenchState.candidate ? {
							candidate_number: workbenchState.candidate.number,
							user_confirmed_candidate: true
						} : {},
						...workbenchState.candidate && input.type === "fibonacci" ? { ratios: input.ratios } : {},
						...input.type === "channel" ? { show_midline: input.showMidline } : {},
						...input.type === "rectangle" ? { show_fill: input.showFill } : {}
					}
				};
			}
			let workbenchMutationActive = false;
			let pendingDrawingFocus = null;
			function finishPendingDrawingFocus(payload) {
				if (!pendingDrawingFocus || payload?._live_chart_session !== pendingDrawingFocus.chartSession) return;
				const focus = pendingDrawingFocus;
				if (focus.symbol !== currentSymbol || !focus.objectId || !(payload.chartCommands || []).some((command) => command.id === focus.objectId)) return;
				if (focusAutoPreview(focus.times)) pendingDrawingFocus = null;
			}
			async function workbenchApplyProposal(proposal) {
				if (workbenchMutationActive) throw new Error(workbenchCopy("图表正在更新，请稍后再操作。", "The chart is updating. Try again shortly."));
				workbenchMutationActive = true;
				const typeSelect = document.getElementById("workbenchType"), clearButton = document.getElementById("clearBtn");
				if (typeSelect) typeSelect.disabled = true;
				if (clearButton) clearButton.disabled = true;
				let candidate = null;
				try {
					const { binding, edit } = proposal;
					const prepared = await workbenchTool("workbench_prepare_edit", {
						...binding,
						request_id: `workbench-draw-${crypto.randomUUID()}`,
						edit
					});
					candidate = prepared.chart_session;
					if (Array.isArray(proposal.focusTimes) && proposal.focusTimes.length && prepared.object?.id) pendingDrawingFocus = {
						chartSession: candidate,
						objectId: prepared.object.id,
						symbol: binding.symbol,
						times: proposal.focusTimes
					};
					const applied = await workbenchTool("workbench_apply_edit", {
						context_ref: binding.context_ref,
						candidate_chart_session: candidate
					});
					window.__DSH_KLINE_REPORT_CONTEXT__?.();
					if (applied.apply_status === "rejected" || applied.apply_status === "failed") throw new Error(applied.reason || "图形应用被拒绝");
					for (let attempt = 0; attempt < 15; attempt++) {
						const status = await workbenchTool("workbench_edit_status", {
							context_ref: binding.context_ref,
							candidate_chart_session: candidate
						});
						if (status.apply_status === "applied") return {
							prepared,
							status
						};
						if ([
							"rejected",
							"failed",
							"outcome_unknown"
						].includes(status.apply_status)) throw new Error(`应用状态：${status.apply_status}。请按候选引用核对，勿重复创建。`);
						await sleep(300);
					}
					throw new Error(`应用仍待确认（${candidate}）；请等待网页状态更新，勿重复创建。`);
				} catch (error) {
					if (candidate && pendingDrawingFocus?.chartSession === candidate) pendingDrawingFocus = null;
					throw error;
				} finally {
					workbenchMutationActive = false;
					if (typeSelect) typeSelect.disabled = false;
					if (clearButton) clearButton.disabled = false;
				}
			}
			const patternState = {
				mode: "price",
				analysis: null,
				selected: null,
				selectedId: null,
				busy: false,
				picking: false,
				manualTimes: [],
				manualBinding: null
			};
			const automaticNine = {
				enabled: false,
				displayBars: 30,
				key: null,
				binding: null,
				result: null,
				loading: false,
				lastAttempt: 0,
				marks: [],
				savedId: null
			};
			const PATTERN_NAMES = {
				double_top: "双顶",
				double_bottom: "双底",
				head_shoulders_top: "头肩顶",
				head_shoulders_bottom: "头肩底",
				platform: "平台"
			};
			const PATTERN_STATUS_SHORT = {
				candidate: "候选",
				pending_confirmation: "待确认",
				price_confirmed: "已确认",
				structurally_invalid: "结构失效",
				breakout_failed: "突破失效",
				expired: "已过期"
			};
			const PATTERN_NAMES_EN = {
				double_top: "Double top",
				double_bottom: "Double bottom",
				head_shoulders_top: "Head and shoulders top",
				head_shoulders_bottom: "Head and shoulders bottom",
				platform: "Platform"
			};
			const PATTERN_STATUS_SHORT_EN = {
				candidate: "Candidate",
				pending_confirmation: "Pending",
				price_confirmed: "Confirmed",
				structurally_invalid: "Invalid",
				breakout_failed: "Failed",
				expired: "Expired"
			};
			function patternLabel(zh, en, value) {
				return (viewLanguage === "en" ? en : zh)[value] || value;
			}
			function patternMessage(message) {
				document.getElementById("patternStatus").textContent = message;
			}
			function automaticNineKey(binding) {
				const source = workbenchDataKey();
				if (source) try {
					const [contextRef, , symbol, raw] = JSON.parse(source);
					const data = JSON.parse(raw);
					delete data.source_chart_session;
					return JSON.stringify([
						contextRef,
						symbol,
						data,
						automaticNine.displayBars
					]);
				} catch {}
				return JSON.stringify([
					binding.context_ref,
					currentSymbol,
					currentInterval,
					currentAdjust,
					currentCandles,
					automaticNine.displayBars
				]);
			}
			function renderAutomaticNineOverlay() {
				kchart?.removeOverlay({ groupId: "automaticNineCount" });
			}
			function automaticNineSetEnabled(enabled) {
				automaticNine.enabled = enabled;
				automaticNine.key = null;
				automaticNine.binding = null;
				automaticNine.result = null;
				automaticNine.marks = [];
				renderAutomaticNineOverlay();
				if (lastChartPayload) drawAgentPatternGroupCommands(lastChartPayload.chartCommands || []);
				if (enabled) automaticNineTick(true);
			}
			async function automaticNineTick(force = false) {
				if (!automaticNine.enabled || automaticNine.loading) return;
				if (currentInterval !== "day") {
					automaticNine.key = null;
					automaticNine.marks = [];
					renderAutomaticNineOverlay();
					if (patternState.mode === "nine") patternMessage(workbenchCopy("九转仅支持已收盘单日线。切回日线后会自动重新计算。", "Nine Count uses closed daily bars. It will recalculate when you return to Daily."));
					return;
				}
				let binding;
				try {
					binding = workbenchCurrentBinding();
				} catch (error) {
					if (patternState.mode === "nine") patternMessage(String(error?.message || error));
					return;
				}
				const key = automaticNineKey(binding);
				if (!force && key === automaticNine.key) return;
				if (!force && Date.now() - automaticNine.lastAttempt < 2e3) return;
				automaticNine.loading = true;
				automaticNine.lastAttempt = Date.now();
				automaticNine.key = key;
				automaticNine.marks = [];
				renderAutomaticNineOverlay();
				if (patternState.mode === "nine") patternMessage(workbenchCopy("正在自动计算最近已收盘日线的九转…", "Counting recent closed daily bars…"));
				try {
					const result = await workbenchTool("workbench_run_chart_function", {
						...binding,
						...automaticDrawingRequest("nine_count", { displayBars: automaticNine.displayBars })
					});
					if (!automaticNine.enabled || automaticNineKey(workbenchCurrentBinding()) !== key) return;
					automaticNine.binding = binding;
					automaticNine.result = result;
					automaticNine.marks = result.summary?.marks || [];
					if (!automaticNine.marks.length) {
						if (patternState.mode === "nine") patternMessage(workbenchCopy("当前范围没有可显示的九转数字。", "No Nine Count numbers are available in this range."));
						return;
					}
					if (patternState.mode === "nine") {
						patternState.analysis = {
							binding,
							dataKey: workbenchDataKey(),
							ref: result.result_ref,
							summary: result.summary,
							mode: "nine"
						};
						patternState.selected = {
							value: result.summary,
							number: null
						};
						patternRenderResults();
						patternMessage(workbenchCopy("正在显示九转计数…", "Displaying Nine Count…"));
					}
					const commands = lastChartPayload?.chartCommands || [];
					const command = commands.find((item) => item.id === automaticNine.savedId) || commands.find((item) => item.type === "DRAW_AGENT_NINE_COUNT" && item.interval === currentInterval);
					const { prepared } = await workbenchApplyProposal({
						binding,
						edit: {
							kind: "nine_count",
							action: command ? "update" : "create",
							...command ? { object_id: command.id } : {},
							result_ref: result.result_ref,
							name: command?.label || "",
							color: command?.color || "warning"
						}
					});
					automaticNine.savedId = prepared.object?.id || command?.id || null;
					if (patternState.mode === "nine") patternState.selectedId = automaticNine.savedId;
					if (patternState.mode === "nine") patternMessage(workbenchCopy(`已显示 ${automaticNine.marks.length} 个计数；行情变化后自动更新。`, `${automaticNine.marks.length} counts shown. They update with the chart.`));
				} catch (error) {
					if (patternState.mode === "nine") patternMessage(String(error?.message || error));
				} finally {
					automaticNine.loading = false;
				}
			}
			function patternDate(time, zone) {
				if (!Number.isSafeInteger(time)) return workbenchCopy("未知", "Unknown");
				try {
					return new Intl.DateTimeFormat("zh-CN", {
						timeZone: zone || "UTC",
						year: "numeric",
						month: "2-digit",
						day: "2-digit"
					}).format(time * 1e3);
				} catch {
					return (/* @__PURE__ */ new Date(time * 1e3)).toISOString().slice(0, 10);
				}
			}
			function patternClearPreview(clearAnalysis = false) {
				if (patternState.picking) {
					patternState.picking = false;
					setDrawingCaptureActive(false);
				}
				patternState.manualTimes = [];
				patternState.manualBinding = null;
				patternState.selected = null;
				if (clearAnalysis) patternState.analysis = null;
			}
			function patternBindingValid() {
				if (!patternState.analysis) return false;
				return workbenchBindingMatches(patternState.analysis.binding, patternState.analysis.dataKey);
			}
			function patternRenderResults() {
				const list = document.getElementById("patternResult");
				list.replaceChildren();
				const selection = document.getElementById("patternSelectionDetail");
				selection.replaceChildren();
				selection.hidden = true;
				const analysis = patternState.analysis;
				if (!analysis) return;
				const summary = analysis.summary, zone = summary.data_quality?.timezone;
				document.getElementById("patternScope").textContent = `${workbenchCopy("截至", "Through")} ${patternDate(summary.as_of, zone).slice(5)}`;
				if (patternState.mode !== "nine") {
					for (const [index, candidate] of (summary.candidates || []).entries()) {
						const button = document.createElement("button");
						button.type = "button";
						button.className = "btn";
						const start = candidate.type === "platform" ? candidate.box?.start_time : candidate.anchors?.[0]?.time;
						const end = candidate.type === "platform" ? candidate.box?.end_time : candidate.anchors?.at(-1)?.time;
						const event = candidate.status === "price_confirmed" && candidate.type === "platform" ? `${patternDate(candidate.confirmed_at, zone).slice(5)} ${candidate.break_direction === "down" ? workbenchCopy("下破", "Down") : workbenchCopy("上破", "Up")}` : patternLabel(PATTERN_STATUS_SHORT, PATTERN_STATUS_SHORT_EN, candidate.status);
						candidateCard(button, `${index + 1}. ${patternLabel(PATTERN_NAMES, PATTERN_NAMES_EN, candidate.type)} · ${event}`, `${patternDate(start, zone).slice(5)}—${patternDate(end, zone).slice(5)}`);
						const selected = patternState.selected?.number === index + 1;
						button.classList.toggle("selected", selected);
						button.setAttribute("aria-pressed", String(selected));
						button.addEventListener("click", () => {
							patternAnalyze(null, index + 1, true);
						});
						list.append(button);
					}
					if (patternState.selected) {
						const candidate = patternState.selected.value;
						if (candidate.volume_evidence?.status === "known") {
							const volume = document.createElement("span");
							volume.textContent = workbenchCopy(`量能为近 20 日均量的 ${candidate.volume_evidence.relative_to_preceding_20.toFixed(2)} 倍`, `Volume ${candidate.volume_evidence.relative_to_preceding_20.toFixed(2)}× the 20-day average`);
							selection.append(volume);
							selection.hidden = false;
						}
					}
				}
			}
			function automaticCandidateIndex(candidates, preferredIndex = 0) {
				return candidates.length ? Math.max(0, Math.min(preferredIndex, candidates.length - 1)) : -1;
			}
			async function patternAnalyze(anchorTimes = null, preferredIndex = 1, explicitSelection = false) {
				if (patternState.mode === "nine") {
					if (!automaticNine.enabled) automaticNineSetEnabled(true);
					else {
						automaticNine.key = null;
						await automaticNineTick(true);
					}
					return;
				}
				if (patternState.busy) {
					patternState.rerun = !anchorTimes;
					patternState.pendingIndex = preferredIndex;
					patternState.pendingExplicit = explicitSelection;
					return;
				}
				patternState.busy = true;
				patternClearPreview(true);
				patternRenderResults();
				try {
					const binding = workbenchCurrentBinding(), bars = Number(document.getElementById("patternBars").value);
					if (!Number.isInteger(bars) || bars < 60 || bars > 300) throw new Error("观察范围超出允许根数。");
					const selectedTool = workbenchType();
					patternMessage(workbenchCopy("正在分析当前已加载的已收盘日线…", "Analyzing the loaded closed daily bars…"));
					const result = await workbenchTool("workbench_run_chart_function", {
						...binding,
						...automaticDrawingRequest(selectedTool, {
							bars,
							anchorTimes
						})
					});
					if (workbenchType() !== selectedTool) return;
					if (JSON.stringify(binding) !== JSON.stringify(workbenchCurrentBinding())) throw new Error("分析期间图表已变化，请重新分析。");
					patternState.analysis = {
						binding,
						dataKey: workbenchDataKey(),
						ref: result.result_ref,
						summary: result.summary,
						mode: "price"
					};
					if (result.summary?.candidates?.length) {
						const candidates = result.summary.candidates;
						const number = automaticCandidateIndex(candidates, explicitSelection || anchorTimes ? preferredIndex - 1 : 0) + 1;
						patternState.selected = {
							value: result.summary.candidates[number - 1],
							number
						};
						patternRenderResults();
						patternMessage(workbenchCopy("正在显示所选图形…", "Displaying the selected drawing…"));
						queueMicrotask(() => {
							if (workbenchState.mode === "patterns" && workbenchType() === selectedTool && patternState.analysis?.ref === result.result_ref) patternApply("save");
						});
					} else {
						patternRenderResults();
						patternMessage(anchorTimes ? workbenchCopy("所选锚点未通过标准形态规则；可重新选点或查看自动候选。", "Selected anchors did not pass the standard rules. Pick again or review automatic candidates.") : workbenchCopy("近期没有符合规则的形态；可换一种图形或手动选点。", "No recent pattern meets the rules. Choose another tool or pick anchors manually."));
					}
				} catch (error) {
					patternMessage(String(error?.message || error));
				} finally {
					patternState.busy = false;
					if (patternState.rerun) {
						patternState.rerun = false;
						if (workbenchState.mode === "patterns" && patternState.mode === "price") patternAnalyze(null, patternState.pendingIndex || 1, !!patternState.pendingExplicit);
					}
				}
			}
			async function patternApply(action) {
				if (patternState.busy) return;
				patternState.busy = true;
				try {
					const binding = workbenchCurrentBinding();
					const commands = lastChartPayload?.chartCommands || [];
					const selectedType = patternState.selected?.value?.type;
					const command = commands.find((c) => c.id === patternState.selectedId) || (action === "save" && patternState.mode === "price" ? commands.find((c) => c.type === "DRAW_AGENT_PRICE_PATTERN" && c.interval === currentInterval && c.pattern?.type === selectedType) : null);
					const kind = action === "save" ? patternState.mode === "nine" ? "nine_count" : "price_pattern" : command?.type === "DRAW_AGENT_NINE_COUNT" ? "nine_count" : "price_pattern";
					if (action !== "save" && !command) throw new Error("图形已变化，请重新识别。");
					if (action === "save" && (!patternState.selected || !patternBindingValid() || patternState.analysis.mode !== patternState.mode)) throw new Error("行情已变化，请重新识别。");
					if (action === "save" && command && command.type !== (kind === "nine_count" ? "DRAW_AGENT_NINE_COUNT" : "DRAW_AGENT_PRICE_PATTERN")) throw new Error("图形类型已变化，请重新识别。");
					const edit = {
						kind,
						action: action === "save" ? command ? "update" : "create" : action,
						...command ? { object_id: command.id } : {},
						...action !== "delete" ? {
							name: document.getElementById("patternName").value.trim(),
							color: document.getElementById("patternColor").value
						} : {},
						...action === "save" ? kind === "nine_count" ? { result_ref: patternState.analysis.ref } : {
							candidate_result_ref: patternState.analysis.ref,
							candidate_number: patternState.selected.number,
							user_confirmed_candidate: true
						} : {}
					};
					patternMessage(workbenchCopy("正在绘图…", "Drawing…"));
					const selected = action === "save" && patternState.mode === "price" ? patternState.selected.value : null;
					const focusTimes = selected?.type === "platform" ? [
						selected.box?.start_time,
						selected.box?.end_time,
						selected.confirmed_at,
						selected.invalidated_at
					].filter(Boolean) : selected?.anchors?.map((anchor) => anchor.time) || [];
					const { prepared, status } = await workbenchApplyProposal({
						binding,
						edit,
						focusTimes
					});
					patternState.selectedId = action === "delete" ? null : prepared.object?.id || patternState.selectedId;
					if (action === "save" && patternState.mode === "price") focusAutoPreview(focusTimes);
					patternRenderResults();
					patternMessage("");
				} catch (error) {
					patternMessage(String(error?.message || error));
				} finally {
					patternState.busy = false;
				}
			}
			function patternSetMode(mode) {
				patternState.mode = mode;
				patternState.selectedId = null;
				patternClearPreview(true);
				const bars = document.getElementById("patternBars");
				bars.min = mode === "nine" ? "30" : "60";
				bars.max = mode === "nine" ? "240" : "300";
				bars.value = mode === "nine" ? String(automaticNine.displayBars) : "240";
				document.getElementById("patternBarsLabel").textContent = t(mode === "nine" ? "displayedDailyBars" : "observedDailyBars");
				document.getElementById("patternManual").hidden = mode === "nine" || ![
					"pattern_double_top",
					"pattern_double_bottom",
					"pattern_head_shoulders_top",
					"pattern_head_shoulders_bottom"
				].includes(workbenchType());
				const selectedName = document.getElementById("workbenchType").selectedOptions[0]?.textContent || "";
				document.getElementById("patternModeTitle").firstElementChild.textContent = selectedName;
				document.getElementById("patternModeTitle").lastElementChild.textContent = mode === "nine" ? workbenchCopy("已收盘日线自动计数；行情变化后重算", "Counts closed daily bars; updates with the chart") : workbenchCopy("自动查找近期候选；可手动选点", "Recent candidates are found automatically; manual anchors are available");
				document.getElementById("patternAnalyze").textContent = workbenchCopy("绘图", "Draw");
				document.getElementById("patternScope").textContent = workbenchCopy("分析当前日线", "Analyzing this daily chart");
				patternRenderResults();
				patternMessage("");
				if (mode === "nine" && automaticNine.result && automaticNine.binding) {
					patternState.analysis = {
						binding: automaticNine.binding,
						dataKey: workbenchDataKey(),
						ref: automaticNine.result.result_ref,
						summary: automaticNine.result.summary,
						mode: "nine"
					};
					patternState.selected = {
						value: automaticNine.result.summary,
						number: null
					};
					patternRenderResults();
				}
			}
			function patternPickPoint(candle) {
				if (!patternState.picking || !candle) return;
				let binding;
				try {
					binding = workbenchCurrentBinding();
				} catch (error) {
					patternClearPreview(true);
					patternMessage(String(error.message));
					return;
				}
				if (JSON.stringify(binding) !== patternState.manualBinding) {
					patternClearPreview(true);
					patternMessage("图表已变化，请重新选点。");
					return;
				}
				const time = Number(candle.time), times = patternState.manualTimes;
				if (times.length && time <= times.at(-1)) {
					patternMessage("请按时间从左到右选择不同的 K 线。");
					return;
				}
				times.push(time);
				const count = workbenchType().replace(/^pattern_/, "").startsWith("head_shoulders") ? 5 : 3;
				if (times.length < count) {
					patternMessage(`已选 ${times.length}/${count} 个锚点；继续从左到右点选。`);
					return;
				}
				patternState.picking = false;
				setDrawingCaptureActive(false);
				patternAnalyze(times.slice());
			}
			async function workbenchConfirm() {
				if (workbenchState.busy) return;
				workbenchState.busy = true;
				try {
					workbenchState.picking = false;
					setDrawingCaptureActive(false);
					syncWorkbenchPickUi();
					const proposal = await workbenchProposal(workbenchState.selectedId ? "update" : "create");
					const current = workbenchCurrentBinding();
					if (JSON.stringify(proposal.binding) !== JSON.stringify(current) || JSON.stringify(proposal.input) !== JSON.stringify(workbenchInputs())) throw new Error("图表已变化，请重新识别或选点。");
					workbenchStatus(workbenchCopy("正在绘图…", "Drawing…"));
					const result = await workbenchApplyProposal({
						...proposal,
						focusTimes: (proposal.input.anchors || []).map((anchor) => anchor.time)
					});
					workbenchState.selectedId = result.prepared.object?.id || workbenchState.selectedId;
					autoDrawingIds.set(autoDrawingKey(proposal.input.type), workbenchState.selectedId);
					workbenchState.candidate = null;
					workbenchState.selectedParameters = workbenchParameterSignature(proposal.input);
					const wasAutoSelected = workbenchState.autoSelected;
					workbenchInvalidate(false);
					workbenchState.autoSelected = wasAutoSelected;
					if (proposal.input.anchors.length) focusAutoPreview(proposal.input.anchors.map((anchor) => anchor.time));
					workbenchStatus(workbenchCopy("已绘图", "Drawn"));
					window.__DSH_KLINE_REPORT_CONTEXT__?.();
					renderDrawingWorkbench();
				} catch (error) {
					workbenchInvalidate(false);
					workbenchStatus(String(error?.message || error));
				} finally {
					workbenchState.busy = false;
				}
			}
			function workbenchManagedObjects() {
				const state = captureChartContext(lastChartPayload?._live_chart_session || window.__DSH_KLINE_INITIAL_CHART_SESSION__);
				return state.state === "ready" ? state.drawings.filter((item) => {
					if (item.origin !== "ai" || item.interval !== currentInterval || ![
						...Object.values(WORKBENCH_KINDS),
						"price_pattern",
						"nine_count"
					].includes(item.kind)) return false;
					const command = lastChartPayload?.chartCommands?.find((cmd) => cmd.id === item.id);
					if (item.kind === "series_line") return ["sma", "ema"].includes(command?.source?.kind) && command?.condition == null;
					if (item.kind === "price_band") return command?.upper_source?.kind === "bbands" && Array.isArray(command?.middle_values);
					if (item.kind === "labeled_polyline") return item.points?.length === 3 && item.points.every((point, index) => point.label === "ABC"[index]) || item.points?.length === 4 && item.points.slice(1).every((point, index) => point.label === "ABC"[index]);
					return true;
				}) : [];
			}
			function renderDrawingWorkbench() {
				const list = document.getElementById("workbenchObjects");
				if (!list) return;
				const scope = currentSymbol && currentCandles.length ? `${currentSymbol}|${currentInterval || ""}|${currentAdjust || ""}` : null;
				if (workbenchState.scope && scope && workbenchState.scope !== scope) {
					const hadDraft = workbenchState.anchors.length > 0 || workbenchState.pending || workbenchState.picking;
					workbenchState.anchors = [];
					workbenchState.selectedId = null;
					workbenchState.selectedParameters = null;
					workbenchState.picking = false;
					workbenchState.replaceIndex = null;
					clearWorkbenchCandidate();
					setDrawingCaptureActive(false);
					workbenchInvalidate();
					renderWorkbenchAnchors();
					if (hadDraft) workbenchStatus("图表已切换，请重新选点。");
				}
				if (scope) workbenchState.scope = scope;
				const objects = workbenchManagedObjects();
				if (workbenchState.candidate) try {
					if (!workbenchBindingMatches(workbenchState.candidate.binding, workbenchState.candidate.dataKey)) {
						clearWorkbenchCandidate();
						workbenchInvalidate();
						workbenchStatus("图表已更新，请重新查找候选。");
					}
				} catch {
					clearWorkbenchCandidate();
					workbenchInvalidate();
				}
				if (workbenchState.selectedId && !objects.some((item) => item.id === workbenchState.selectedId)) {
					workbenchState.selectedId = null;
					workbenchState.selectedParameters = null;
					workbenchInvalidate();
				}
				list.replaceChildren();
				const indicators = document.getElementById("indicatorSavedObjects");
				indicators?.replaceChildren();
				for (const item of objects) {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "btn";
					button.classList.toggle("selected", item.id === workbenchState.selectedId);
					const command = lastChartPayload?.chartCommands?.find((cmd) => cmd.id === item.id);
					button.textContent = item.name || (item.kind === "price_pattern" ? patternLabel(PATTERN_NAMES, PATTERN_NAMES_EN, command?.pattern?.type) || workbenchCopy("价格形态", "Price pattern") : item.kind === "nine_count" ? workbenchCopy("九转", "Nine Count") : item.kind);
					button.title = item.id;
					button.addEventListener("click", () => selectWorkbenchObject(item.id));
					if (["series_line", "price_band"].includes(item.kind)) indicators?.append(button);
					else list.append(button);
				}
				document.querySelector(".indicator-saved-tools").hidden = !indicators?.childElementCount;
				document.querySelector(".workbench-saved").hidden = list.childElementCount === 0;
				document.querySelector(".workbench-saved summary").textContent = `${t("savedShapes")} · ${list.childElementCount}`;
				document.querySelector(".workbench-legacy").hidden = activeUserDrawings().length === 0;
				if (patternState.analysis && patternState.analysis.binding.symbol !== currentSymbol) {
					patternClearPreview(true);
					patternRenderResults();
				}
			}
			function selectWorkbenchObject(id) {
				const object = workbenchManagedObjects().find((item) => item.id === id);
				if (!object) return;
				const cmd = lastChartPayload?.chartCommands?.find((item) => item.id === id);
				if (object.kind === "labeled_polyline" && object.points?.length === 4 && cmd) {
					drawingSelect(id);
					drawingInteraction.editingId = id;
					renderDrawingInteraction();
					focusAutoPreview(object.points.map((point) => point.time));
					return;
				}
				if (object.kind === "price_pattern") {
					const p = cmd?.pattern;
					const times = p?.type === "platform" ? [
						p.box?.start_time,
						p.box?.end_time,
						p.confirmed_at
					] : p?.anchors?.map((anchor) => anchor.time);
					if (times) focusAutoPreview(times.filter(Boolean));
					workbenchStatus(workbenchCopy("已定位到图形", "Focused drawing"));
					return;
				}
				if (object.kind === "nine_count") {
					workbenchStatus(workbenchCopy("九转计数已显示在图上", "Nine Count is shown on the chart"));
					return;
				}
				let type = {
					horizontal_line: "horizontal",
					trend_line: "trend",
					channel: "channel",
					rectangle: "rectangle",
					fibonacci_retracement: "fibonacci",
					labeled_polyline: "abc",
					price_band: "boll"
				}[object.kind] || "sma";
				if (object.kind === "series_line" && cmd?.source?.kind === "ema") type = "ema";
				workbenchState.mode = [
					"sma",
					"ema",
					"boll"
				].includes(type) ? "indicator" : "drawing";
				document.getElementById("drawingWorkbench").classList.add("open");
				document.getElementById("drawingWorkbenchToggle").setAttribute("aria-expanded", String(workbenchState.mode === "drawing"));
				document.getElementById("workbenchTypeField").hidden = workbenchState.mode === "indicator";
				const indicatorTitle = document.getElementById("workbenchIndicatorTitle");
				indicatorTitle.hidden = workbenchState.mode !== "indicator";
				indicatorTitle.textContent = workbenchState.mode === "indicator" ? `${type.toUpperCase()} 独立对象` : "";
				setWorkbenchType(type);
				workbenchState.selectedId = id;
				document.getElementById("workbenchName").value = object.name || "";
				document.getElementById("workbenchColor").value = object.color || "info";
				if (["sma", "ema"].includes(type)) document.getElementById("workbenchPeriod").value = cmd?.source?.period || 20;
				if (type === "boll") {
					document.getElementById("workbenchPeriod").value = cmd?.upper_source?.period || 20;
					document.getElementById("workbenchDeviation").value = cmd?.upper_source?.deviation_up || 2;
				}
				if (type === "horizontal") document.getElementById("workbenchPrice").value = object.price;
				if (type === "fibonacci") document.getElementById("workbenchRatios").value = (object.ratios || [
					0,
					.236,
					.382,
					.5,
					.618,
					.786,
					1
				]).join(",");
				if (type === "channel") document.getElementById("workbenchMidline").value = object.show_midline === false ? "no" : "yes";
				if (type === "rectangle") document.getElementById("workbenchFill").value = object.show_fill === false ? "no" : "yes";
				if (type === "trend" || type === "channel" || type === "fibonacci") workbenchState.anchors = (object.points || []).map((p) => ({
					time: p.time,
					price: p.price
				}));
				if (type === "rectangle") workbenchState.anchors = [{
					time: object.start_time,
					price: object.upper_price
				}, {
					time: object.end_time,
					price: object.lower_price
				}];
				if (type === "abc") workbenchState.anchors = (object.points || []).map((p) => ({
					time: p.time,
					price: p.price
				}));
				workbenchState.selectedParameters = workbenchParameterSignature(workbenchInputs());
				renderWorkbenchAnchors();
				renderDrawingWorkbench();
				workbenchStatus(`正在编辑“${object.name || object.kind}”；修改后会直接更新图形。`);
			}
			function resetChartViewport() {
				fitChartToData();
			}
			function zoomChartViewport(direction) {
				if (!kchart || currentCandles.length < 2 || ![-1, 1].includes(direction)) return false;
				const current = Number(kchart.getBarSpace?.());
				if (!Number.isFinite(current) || current <= 0) return false;
				let next = Math.max(4, Math.min(50, Math.round(current * (direction > 0 ? 1.5 : 1 / 1.5))));
				const savedFocus = lastFocusedDrawing?.symbol === currentSymbol && lastFocusedDrawing?.interval === currentInterval ? lastFocusedDrawing.times : null;
				const patternTimes = activeAutoPreviewTimes() || savedFocus;
				if (direction > 0 && patternTimes?.length > 1) {
					const positions = patternTimes.map((time) => currentCandles.findIndex((row) => Number(row.time) === Number(time)));
					if (positions.every((index) => index >= 0)) {
						const chartWidth = Number(document.getElementById("klineChart")?.clientWidth) || 0;
						const span = Math.max(...positions) - Math.min(...positions);
						if (chartWidth > MIN_CHART_RENDER_WIDTH) next = Math.min(next, Math.max(current, Math.floor((chartWidth - 160) / (span + 8))));
					}
				}
				if (next === current) return false;
				const visible = kchart.getVisibleRange?.();
				const midpoint = visible && Number.isFinite(visible.from) && Number.isFinite(visible.to) ? Math.max(0, Math.min(currentCandles.length - 1, Math.round((visible.from + visible.to) / 2))) : null;
				kchart.setBarSpace?.(next);
				if (patternTimes?.length) focusAutoPreview(patternTimes, { adjustZoom: false });
				else if (midpoint != null && currentCandles[midpoint]?.time != null) focusAutoPreview([currentCandles[midpoint].time], { adjustZoom: false });
				scheduleChartOverlayRender();
				return true;
			}
			function fitChartToData() {
				if (!kchart || currentCandles.length < 2) return;
				const chartEl = document.getElementById("klineChart");
				const width = Number(chartEl?.clientWidth) || 0;
				if (width < MIN_CHART_RENDER_WIDTH) return;
				const plotWidth = Math.max(160, width - 132);
				const rightInfoGutter = rightAxisGutterWidth();
				const dataWidth = Math.max(160, plotWidth - rightInfoGutter);
				chartEl.parentElement?.style.setProperty("--chart-right-gutter", `${rightInfoGutter}px`);
				const windowRows = cropRowsForRange(currentCandles);
				const visibleCount = Math.max(2, windowRows.length);
				const minimumBarSpace = currentRangeKey === "5y" ? 16 : currentRangeKey === "1y" || currentRangeKey === "ytd" ? 12 : 4;
				const fillFactor = visibleCount <= 90 ? .94 : .88;
				const barSpace = Math.max(minimumBarSpace, Math.min(50, Math.round(dataWidth / visibleCount * fillFactor)));
				const visibleBarCapacity = plotWidth / barSpace;
				const rightPaddingBars = visibleCount < visibleBarCapacity ? Math.max(1, visibleBarCapacity - visibleCount) : Math.max(1, rightInfoGutter / barSpace);
				try {
					kchart.setBarSpace?.(barSpace);
				} catch {}
				try {
					kchart.setOffsetRightDistance?.(Math.round(rightPaddingBars * barSpace));
				} catch {}
				scheduleChartOverlayRender();
			}
			function actionCandle(data) {
				const candidate = data?.kLineData || data?.data?.kLineData || data?.data || data;
				const timestamp = Number(candidate?.timestamp ?? candidate?.time);
				if (!Number.isFinite(timestamp)) return null;
				return nearestCandle(Math.floor((timestamp > 1e10 ? timestamp : timestamp * 1e3) / 1e3));
			}
			function chartPointForCandle(candle) {
				if (!kchart || !candle) return null;
				try {
					const converted = kchart.convertToPixel?.([{
						timestamp: Number(candle.time) * 1e3,
						value: Number(candle.close)
					}], {
						paneId: "candle_pane",
						absolute: true
					});
					const point = Array.isArray(converted) ? converted[0] : converted;
					const x = Number(point?.x);
					const y = Number(point?.y);
					return Number.isFinite(x) && Number.isFinite(y) ? {
						x,
						y
					} : null;
				} catch {
					return null;
				}
			}
			function chartXForCandle(candle) {
				return chartPointForCandle(candle)?.x ?? null;
			}
			function positionRangeStatsCard() {
				const card = document.getElementById("rangeStatsCard");
				const wrap = document.querySelector(".chart-wrap");
				if (!card || card.hidden || !wrap) return;
				const start = chartPointForCandle(rangePickStart?.candle);
				const end = chartPointForCandle(rangePickEnd?.candle);
				if (!start || !end) {
					card.style.left = "50%";
					card.style.top = "10px";
					card.style.transform = "translateX(-50%)";
					return;
				}
				const gap = 8;
				const width = card.offsetWidth;
				const height = card.offsetHeight;
				const maxLeft = Math.max(gap, wrap.clientWidth - width - gap);
				const left = Math.max(gap, Math.min(maxLeft, (start.x + end.x) / 2 - width / 2));
				const high = Math.min(start.y, end.y);
				const low = Math.max(start.y, end.y);
				let top = high - height - 12;
				if (top < gap) top = low + 12;
				top = Math.max(gap, Math.min(Math.max(gap, wrap.clientHeight - height - gap), top));
				card.style.left = `${Math.round(left)}px`;
				card.style.top = `${Math.round(top)}px`;
				card.style.transform = "none";
			}
			function renderIntradaySessionGuides() {
				const layer = document.getElementById("sessionGuideLayer");
				const chartEl = document.getElementById("klineChart");
				if (!layer || !chartEl) return;
				layer.replaceChildren();
				if (!isIntradayPresentation() || !currentCandles.length) return;
				const sessions = [];
				for (const candle of currentCandles) {
					const key = fmtDate(candle.time);
					const last = sessions.at(-1);
					if (!last || last.key !== key) sessions.push({
						key,
						first: candle,
						last: candle
					});
					else last.last = candle;
				}
				const width = Number(chartEl.clientWidth) || 0;
				const position = (candle) => {
					const x = chartXForCandle(candle);
					return Number.isFinite(x) && width > 0 ? Math.max(40, Math.min(width - 76, x)) : null;
				};
				if (currentRangeKey === "5d") {
					sessions.slice(1).forEach((session) => {
						const x = position(session.first);
						if (x === null) return;
						const line = document.createElement("span");
						line.className = "session-guide-divider";
						line.style.left = `${x}px`;
						layer.append(line);
					});
					return;
				}
				if (currentRangeKey !== "1d" || !sessions.length) return;
				const session = sessions.at(-1);
				const firstOpen = Number(session.first.open_time);
				const sessionOpen = Number.isFinite(firstOpen) && firstOpen > 0 ? firstOpen : Number(session.first.time) - intradayIntervalValue() * 60;
				[[
					session.first,
					"start",
					t("sessionOpen"),
					fmtTime(sessionOpen)
				], [
					session.last,
					"end",
					t("sessionClose"),
					fmtTime(session.last.time)
				]].forEach(([candle, edge, labelText, timeText]) => {
					const x = position(candle);
					if (x === null) return;
					const label = document.createElement("span");
					label.className = `session-guide-label ${edge}`;
					label.style.left = `${x}px`;
					label.style.top = `${Math.max(28, chartBaseHeight() - 18)}px`;
					label.textContent = `${timeText} ${labelText}`;
					layer.append(label);
				});
			}
			function onCrosshairChange(data) {
				const candle = actionCandle(data);
				if (!candle) {
					const label = document.getElementById("crosshairTimeLabel");
					if (label) label.hidden = true;
					renderChartMeta(currentCandles.at(-1));
					renderComparisonLegend(currentCandles.at(-1));
					return;
				}
				crosshairCandle = candle;
				renderChartMeta(candle);
				renderComparisonLegend(candle);
				const label = document.getElementById("crosshairTimeLabel");
				const chartEl = document.getElementById("klineChart");
				if (!label || !chartEl) return;
				const candidate = data?.coordinate || data?.data?.coordinate || {};
				let x = Number(candidate?.x);
				if (!Number.isFinite(x)) try {
					const converted = kchart?.convertToPixel?.([{
						timestamp: Number(candle.time) * 1e3,
						value: Number(candle.close)
					}], {
						paneId: "candle_pane",
						absolute: true
					});
					const point = Array.isArray(converted) ? converted[0] : converted;
					x = Number(point?.x);
				} catch {}
				const width = Number(chartEl.clientWidth) || 0;
				if (Number.isFinite(x) && width > 0) label.style.left = `${Math.max(38, Math.min(width - 38, x))}px`;
				label.textContent = fmtCandleTimestamp(candle);
				const mainPaneBottom = Math.min(Number(chartEl.clientHeight) || 0, chartBaseHeight());
				label.style.top = `${Math.max(4, mainPaneBottom - (label.offsetHeight || 16) - 4)}px`;
				label.hidden = false;
			}
			function candleAtChartPoint(clientX, clientY) {
				const chartEl = document.getElementById("klineChart");
				if (!kchart || !chartEl) return null;
				const rect = chartEl.getBoundingClientRect();
				const mainRect = kchart.getDom?.("candle_pane", "main")?.getBoundingClientRect?.();
				const pixel = {
					x: clientX - (mainRect?.left ?? rect.left),
					y: clientY - rect.top
				};
				try {
					const converted = kchart.convertFromPixel?.([pixel], {
						paneId: "candle_pane",
						absolute: true
					});
					const point = Array.isArray(converted) ? converted[0] : converted;
					const timestamp = Number(point?.timestamp ?? point?.time);
					if (Number.isFinite(timestamp)) return nearestCandle(Math.floor((timestamp > 1e10 ? timestamp : timestamp * 1e3) / 1e3));
				} catch (error) {
					console.warn("chart coordinate lookup", error);
				}
				if (currentCandles.length && rect.width > 0) {
					const ratio = Math.max(0, Math.min(1, pixel.x / (mainRect?.width || rect.width)));
					return currentCandles[Math.round(ratio * (currentCandles.length - 1))] || null;
				}
				return null;
			}
			function hideChartContextMenu() {
				const menu = document.getElementById("chartContextMenu");
				if (!menu) return;
				menu.classList.remove("open");
				menu.style.left = "";
				menu.style.top = "";
			}
			function showChartContextMenu(candle, clientX, clientY) {
				const chartWrap = document.querySelector(".chart-wrap");
				const menu = document.getElementById("chartContextMenu");
				if (!chartWrap || !menu || !candle) return;
				const watchButton = document.getElementById("contextAddWatchBtn");
				if (watchButton) watchButton.textContent = watchedSymbol(currentSymbol) ? t("removeWatch") : t("addWatch");
				const rect = chartWrap.getBoundingClientRect();
				menu.classList.add("open");
				const width = menu.offsetWidth || 150;
				const height = menu.offsetHeight || 72;
				menu.style.left = `${Math.max(4, Math.min(clientX - rect.left, rect.width - width - 4))}px`;
				menu.style.top = `${Math.max(4, Math.min(clientY - rect.top, rect.height - height - 4))}px`;
			}
			function initChartContextMenu() {
				const chartEl = document.getElementById("klineChart");
				if (!chartEl || chartEl.dataset.contextMenuBound) return;
				chartEl.dataset.contextMenuBound = "true";
				document.getElementById("drawingCaptureLayer")?.addEventListener("pointerdown", (event) => {
					if (!drawingMode && !levelPlaceMode && !workbenchState.picking && !patternState.picking) return;
					const candle = candleAtChartPoint(event.clientX, event.clientY) || crosshairCandle;
					if (!candle) return;
					if (patternState.picking) {
						patternPickPoint(candle);
						return;
					}
					if (workbenchState.picking) {
						workbenchPoint(candle);
						return;
					}
					if (levelPlaceMode) {
						finishLevelAtCandle(candle);
						return;
					}
					finishDrawing(candle);
				});
				chartEl.addEventListener("contextmenu", (event) => {
					const candle = candleAtChartPoint(event.clientX, event.clientY) || crosshairCandle || currentSelection?.candle;
					if (!candle) return;
					event.preventDefault();
					showChartContextMenu(candle, event.clientX, event.clientY);
				});
				chartEl.addEventListener("pointerdown", (event) => {
					if (event.pointerType !== "touch") return;
					chartLongPressOrigin = {
						x: event.clientX,
						y: event.clientY
					};
					chartLongPressTimer = window.setTimeout(() => {
						const candle = candleAtChartPoint(event.clientX, event.clientY) || crosshairCandle || currentSelection?.candle;
						if (candle) showChartContextMenu(candle, event.clientX, event.clientY);
						chartLongPressTimer = null;
					}, 560);
				});
				const clearLongPress = (event) => {
					if (event?.type === "pointermove" && chartLongPressOrigin && Math.hypot(event.clientX - chartLongPressOrigin.x, event.clientY - chartLongPressOrigin.y) < 12) return;
					if (chartLongPressTimer) window.clearTimeout(chartLongPressTimer);
					chartLongPressTimer = null;
					chartLongPressOrigin = null;
				};
				chartEl.addEventListener("pointermove", clearLongPress);
				chartEl.addEventListener("pointerup", clearLongPress);
				chartEl.addEventListener("pointercancel", clearLongPress);
				chartEl.addEventListener("pointerleave", () => {
					const label = document.getElementById("crosshairTimeLabel");
					if (label) label.hidden = true;
				});
			}
			function clearBackendIndicators() {
				if (!kchart) return;
				const names = [
					"ftvMA",
					"ftvMA1",
					"ftvMA2",
					"ftvMA3",
					"ftvMA4",
					"ftvMA5",
					"ftvMA6",
					...registeredMaGroupIndicators,
					...activeAgentSeriesIndicators,
					...activeAgentBandIndicators,
					...activeAgentStickIndicators,
					...activeComparisonIndicators,
					"ftvEMA",
					"ftvVWAP",
					"ftvBOLL",
					"ftvMACD",
					"ftvMACDHist",
					"ftvKDJ",
					"ftvVOLWan",
					"ftvVOLK",
					"ftvRSI",
					"ftvATR"
				];
				for (const n of names) {
					try {
						kchart.removeIndicator({ name: n });
					} catch {}
					try {
						kchart.removeIndicator("candle_pane", n);
					} catch {}
					try {
						kchart.removeIndicator("vol_pane", n);
					} catch {}
					try {
						kchart.removeIndicator("macd_pane", n);
					} catch {}
					try {
						kchart.removeIndicator("kdj_pane", n);
					} catch {}
					try {
						kchart.removeIndicator("rsi_pane", n);
					} catch {}
					try {
						kchart.removeIndicator("atr_pane", n);
					} catch {}
				}
				activeMaGroupName = null;
				activeAgentSeriesIndicators.clear();
				agentSeriesRegistry.clear();
				activeAgentBandIndicators.clear();
				agentBandRegistry.clear();
				activeAgentStickIndicators.clear();
				agentStickRegistry.clear();
				patternGroupRegistry.clear();
				activeComparisonIndicators.clear();
				comparisonRenderState = null;
			}
			function registerComparisonIndicator(color) {
				if (!window.klinecharts) return null;
				const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : COMPARISON_COLORS[0];
				const name = `ftvCompare${safeColor.slice(1)}`;
				if (registeredComparisonIndicators.has(name)) return name;
				window.klinecharts.registerIndicator({
					name,
					shortName: "",
					series: "price",
					precision: 2,
					createTooltipDataSource: () => ({
						name: "",
						calcParamsText: "",
						values: []
					}),
					calc: (dataList, indicator) => {
						const map = indicator?.extendData?.map || {};
						return (dataList || []).map((row) => {
							const value = map[row.timestamp];
							return Number.isFinite(value) ? { value } : {};
						});
					},
					figures: [{
						key: "value",
						title: "",
						type: "line",
						attrs: (params) => {
							const cur = params?.coordinate?.current;
							const next = params?.coordinate?.next;
							if (!cur || cur.value === void 0 || !next || next.value === void 0) return null;
							return { coordinates: [{
								x: cur.x,
								y: cur.value
							}, {
								x: next.x,
								y: next.value
							}] };
						},
						styles: () => ({
							color: `${safeColor}b8`,
							size: 1.6
						})
					}]
				});
				registeredComparisonIndicators.add(name);
				return name;
			}
			function registerMaGroupIndicator(periods) {
				const normalized = periods.map((period) => Number(period)).filter((period) => Number.isInteger(period) && period >= 2 && period <= 200).slice(0, 6);
				if (!window.klinecharts || !normalized.length) return null;
				const name = `ftvMAG${normalized.join("_")}`;
				if (registeredMaGroupIndicators.has(name)) return name;
				const figures = normalized.map((period, index) => ({
					key: `ma${index}`,
					title: `MA${period}: `,
					type: "line",
					attrs: (params) => {
						const cur = params?.coordinate?.current;
						const next = params?.coordinate?.next;
						const currentValue = cur?.[`ma${index}`];
						const nextValue = next?.[`ma${index}`];
						if (!cur || currentValue === void 0 || !next || nextValue === void 0) return null;
						return { coordinates: [{
							x: cur.x,
							y: currentValue
						}, {
							x: next.x,
							y: nextValue
						}] };
					},
					styles: () => ({
						color: chartColors().ma[index % chartColors().ma.length],
						size: 1.5
					})
				}));
				window.klinecharts.registerIndicator({
					name,
					shortName: "MA",
					series: "price",
					precision: 2,
					createTooltipDataSource: () => ({
						name: "",
						calcParamsText: "",
						values: []
					}),
					calc: (dataList, indicator) => {
						const maps = indicator?.extendData?.maps || {};
						const mapNames = indicator?.extendData?.mapNames || [];
						return (dataList || []).map((row) => {
							const result = {};
							normalized.forEach((period, index) => {
								const value = (maps[mapNames[index]] || maps[`ma${period}`] || {})[row.timestamp];
								result[`ma${index}`] = Number.isFinite(value) ? value : void 0;
							});
							return result;
						});
					},
					figures
				});
				registeredMaGroupIndicators.add(name);
				return name;
			}
			function registerVwapIndicator() {
				const name = "ftvVWAP";
				if (!window.klinecharts || registeredMaIndicators.has(name)) return;
				window.klinecharts.registerIndicator({
					name,
					shortName: "VWAP",
					series: "price",
					precision: 2,
					calc: (dataList, indicator) => {
						const map = indicator?.extendData?.map || {};
						return (dataList || []).map((row) => {
							const value = map[row.timestamp];
							return Number.isFinite(value) ? { value } : {};
						});
					},
					figures: [{
						key: "value",
						title: "VWAP: ",
						type: "line",
						attrs: (params) => {
							const cur = params?.coordinate?.current;
							const next = params?.coordinate?.next;
							if (!cur || cur.value === void 0 || !next || next.value === void 0) return null;
							return { coordinates: [{
								x: cur.x,
								y: cur.value
							}, {
								x: next.x,
								y: next.value
							}] };
						},
						styles: () => ({
							color: chartColors().vwap,
							size: 1.5
						})
					}]
				});
				registeredMaIndicators.add(name);
			}
			function shouldRenderIndicatorSeries(cmd, payload) {
				if (!cmd || !payload) return false;
				const name = String(cmd.name || "").toLowerCase();
				if ({
					ma: maVisible,
					ema: emaVisible,
					vwap: vwapVisible,
					vol: volVisible,
					macd: macdVisible,
					kdj: kdjVisible,
					boll: bollVisible,
					rsi: rsiVisible,
					atr: atrVisible
				}[name]) return true;
				if (payload.local_render || payload.indicators_explicit === true) return true;
				return false;
			}
			function applyIndicatorSeries(cmd) {
				if (!kchart || !cmd) return;
				const name = String(cmd.name || "").toLowerCase();
				const rawData = cmd.data || {};
				const maps = {};
				for (const [k, v] of Object.entries(rawData)) maps[k] = seriesKeysToMs(v);
				activeIndicatorMaps.set(name, maps);
				if (name === "ma") {
					const periods = Array.isArray(cmd.params?.periods) ? cmd.params.periods : [];
					const maEntries = Object.entries(maps);
					activeMaMaps = maEntries.slice(0, 6).map(([mapName, map], index) => ({
						period: Number(periods[index]) || Number(String(mapName).replace(/^ma/, "")) || index + 1,
						map,
						color: chartColors().ma[index % chartColors().ma.length]
					}));
					try {
						activeMaGroupName = registerMaGroupIndicator(activeMaMaps.map((series) => series.period));
						const maps = Object.fromEntries(maEntries.slice(0, 6).map(([mapName, map]) => [mapName, map]));
						if (activeMaGroupName) kchart.createIndicator({
							name: activeMaGroupName,
							extendData: {
								maps,
								mapNames: maEntries.slice(0, 6).map(([mapName]) => mapName)
							}
						}, true, { id: "candle_pane" });
					} catch (error) {
						console.warn("ftvMA", error);
					}
				} else if (name === "ema") try {
					kchart.createIndicator({
						name: "ftvEMA",
						extendData: { maps }
					}, true, { id: "candle_pane" });
				} catch (error) {
					console.warn("ftvEMA", error);
				}
				else if (name === "vwap") {
					const map = maps.vwap || {};
					activeVwapMap = {
						map,
						color: chartColors().vwap
					};
					activeIndicatorMaps.set(name, { vwap: map });
					try {
						registerVwapIndicator();
						kchart.createIndicator({
							name: "ftvVWAP",
							extendData: { map }
						}, Boolean(maVisible), { id: "candle_pane" });
					} catch (error) {
						console.warn("ftvVWAP", error);
					}
				} else if (name === "boll") try {
					kchart.createIndicator({
						name: "ftvBOLL",
						extendData: { maps }
					}, true, { id: "candle_pane" });
				} catch (e) {
					console.warn("ftvBOLL", e);
				}
				else if (name === "vol") try {
					const volumeIndicator = volumeUnitDefinition().key === "k" ? "ftvVOLK" : "ftvVOLWan";
					kchart.createIndicator({
						name: volumeIndicator,
						extendData: { maps }
					}, false, paneLayout("vol"));
				} catch (e) {
					console.warn("ftvVOL", e);
				}
				else if (name === "macd") try {
					kchart.createIndicator({
						name: "ftvMACDHist",
						extendData: { maps }
					}, false, paneLayout("macd"));
					kchart.createIndicator({
						name: "ftvMACD",
						extendData: { maps }
					}, true, paneLayout("macd"));
				} catch (e) {
					console.warn("ftvMACD", e);
				}
				else if (name === "kdj") try {
					kchart.createIndicator({
						name: "ftvKDJ",
						extendData: { maps }
					}, false, paneLayout("kdj"));
				} catch (e) {
					console.warn("ftvKDJ", e);
				}
				else if (name === "rsi") try {
					kchart.createIndicator({
						name: "ftvRSI",
						extendData: { maps }
					}, false, paneLayout("rsi"));
				} catch (e) {
					console.warn("ftvRSI", e);
				}
				else if (name === "atr") try {
					kchart.createIndicator({
						name: "ftvATR",
						extendData: { maps }
					}, false, paneLayout("atr"));
				} catch (e) {
					console.warn("ftvATR", e);
				}
			}
			function drawHorizontalLineCommands(commands, strict = false) {
				if (!kchart || !currentCandles.length) return;
				kchart.removeOverlay({ groupId: "agentHorizontalLines" });
				const timestamp = Number(currentCandles.at(-1).time) * 1e3;
				for (const cmd of commands || []) {
					if (cmd?.type !== "DRAW_HORIZONTAL_LINE") continue;
					const price = Number(cmd.price);
					if (!Number.isFinite(price) || price <= 0) continue;
					const created = kchart.createOverlay({
						name: "ftvHorizontalLine",
						id: cmd.id,
						groupId: "agentHorizontalLines",
						paneId: "candle_pane",
						lock: true,
						onClick: () => {
							drawingSelect(cmd.id);
							return true;
						},
						onRightClick: (event) => {
							event.preventDefault();
							return true;
						},
						points: [{
							timestamp,
							value: price
						}],
						extendData: {
							label: cmd.label || "",
							price,
							colorName: cmd.color || "info"
						}
					});
					if (strict && !created) throw new Error("水平线对象创建失败");
				}
			}
			function drawAgentTrendLineCommands(commands, strict = false) {
				if (!kchart) return;
				kchart.removeOverlay({ groupId: "agentTrendLines" });
				const times = new Set(currentCandles.map((row) => Number(row.time)));
				for (const cmd of commands || []) {
					if (cmd?.type !== "DRAW_AGENT_TREND_LINE") continue;
					const start = Number(cmd.from?.time), end = Number(cmd.to?.time);
					const startPrice = Number(cmd.from?.price), endPrice = Number(cmd.to?.price);
					if (!times.has(start) || !times.has(end) || start >= end || !Number.isFinite(startPrice) || !Number.isFinite(endPrice) || startPrice <= 0 || endPrice <= 0) continue;
					const created = kchart.createOverlay({
						name: "ftvTrendLine",
						id: cmd.id,
						groupId: "agentTrendLines",
						paneId: "candle_pane",
						lock: true,
						onClick: () => {
							drawingSelect(cmd.id);
							return true;
						},
						onRightClick: (event) => {
							event.preventDefault();
							return true;
						},
						points: [{
							timestamp: start * 1e3,
							value: startPrice
						}, {
							timestamp: end * 1e3,
							value: endPrice
						}],
						extendData: {
							label: cmd.label || "",
							colorName: cmd.color || "info",
							agent: true
						}
					});
					if (strict && !created) throw new Error("趋势线对象创建失败");
				}
			}
			function drawAgentChannelCommands(commands, strict = false) {
				if (!kchart) return;
				kchart.removeOverlay({ groupId: "agentChannels" });
				const times = new Set(currentCandles.map((row) => Number(row.time)));
				for (const cmd of commands || []) {
					if (cmd?.type !== "DRAW_AGENT_CHANNEL" || cmd.interval !== currentInterval || cmd.geometry_basis !== "candle_index_linear_price") continue;
					const start = Number(cmd.from?.time), end = Number(cmd.to?.time), third = Number(cmd.parallel?.time);
					if (!times.has(start) || !times.has(end) || !times.has(third) || start >= end || third < start || third > end) continue;
					const anchors = [
						cmd.upper?.from,
						cmd.upper?.to,
						cmd.lower?.from,
						cmd.lower?.to
					];
					if (anchors.some((point, index) => Number(point?.time) !== (index % 2 ? end : start) || !Number.isFinite(Number(point?.price)) || Number(point.price) <= 0)) continue;
					const startWidth = Number(anchors[0].price) - Number(anchors[2].price);
					const endWidth = Number(anchors[1].price) - Number(anchors[3].price);
					const widthTolerance = Math.max(startWidth, endWidth) * 1e-8 + Math.max(...anchors.map((point) => Number(point.price))) * Number.EPSILON * 16;
					if (startWidth <= 0 || endWidth <= 0 || Math.abs(startWidth - endWidth) > widthTolerance) continue;
					const created = kchart.createOverlay({
						name: "ftvAgentChannel",
						id: cmd.id,
						groupId: "agentChannels",
						paneId: "candle_pane",
						lock: true,
						onClick: () => {
							drawingSelect(cmd.id);
							return true;
						},
						onRightClick: (event) => {
							event.preventDefault();
							return true;
						},
						points: anchors.map((point) => ({
							timestamp: Number(point.time) * 1e3,
							value: Number(point.price)
						})),
						extendData: {
							label: cmd.label || "",
							colorName: cmd.color || "info",
							showMidline: cmd.show_midline !== false
						}
					});
					if (strict && !created) throw new Error("通道对象创建失败");
				}
			}
			function drawAgentRectangleCommands(commands, strict = false) {
				if (!kchart) return;
				kchart.removeOverlay({ groupId: "agentRectangles" });
				const times = new Set(currentCandles.map((row) => Number(row.time)));
				for (const cmd of commands || []) {
					if (cmd?.type !== "DRAW_AGENT_RECTANGLE" || cmd.interval !== currentInterval) continue;
					const start = Number(cmd.start_time), end = Number(cmd.end_time);
					const lower = Number(cmd.lower_price), upper = Number(cmd.upper_price);
					if (!times.has(start) || !times.has(end) || start >= end || !Number.isFinite(lower) || !Number.isFinite(upper) || lower <= 0 || lower >= upper) continue;
					const created = kchart.createOverlay({
						name: "ftvAgentRectangle",
						id: cmd.id,
						groupId: "agentRectangles",
						paneId: "candle_pane",
						lock: true,
						zLevel: -1,
						onClick: () => {
							drawingSelect(cmd.id);
							return true;
						},
						onRightClick: (event) => {
							event.preventDefault();
							return true;
						},
						points: [{
							timestamp: start * 1e3,
							value: upper
						}, {
							timestamp: end * 1e3,
							value: lower
						}],
						extendData: {
							label: cmd.label || "",
							colorName: cmd.color || "info",
							showFill: cmd.show_fill !== false
						}
					});
					if (strict && !created) throw new Error("平台框对象创建失败");
				}
			}
			function drawAgentFibonacciCommands(commands, strict = false) {
				if (!kchart) return;
				kchart.removeOverlay({ groupId: "agentFibonacci" });
				const times = new Set(currentCandles.map((row) => Number(row.time)));
				for (const cmd of commands || []) {
					if (cmd?.type !== "DRAW_AGENT_FIBONACCI" || cmd.interval !== currentInterval) continue;
					if (!times.has(cmd.from?.time) || !times.has(cmd.to?.time)) continue;
					if (!(cmd.geometry_basis === "linear_price_retracement" && cmd.from.time < cmd.to.time && Number.isFinite(cmd.from.price) && Number.isFinite(cmd.to.price) && cmd.from.price > 0 && cmd.to.price > 0 && cmd.from.price !== cmd.to.price && Array.isArray(cmd.ratios) && cmd.ratios.length > 0 && cmd.ratios.length <= 16 && Array.isArray(cmd.levels) && cmd.levels.length === cmd.ratios.length && cmd.ratios.every((r, i) => {
						const level = cmd.levels[i], expected = cmd.to.price - r * (cmd.to.price - cmd.from.price);
						return typeof r === "number" && Number.isFinite(r) && r >= 0 && r <= 1 && (!i || r > cmd.ratios[i - 1]) && level?.ratio === r && Number.isFinite(level.price) && level.price > 0 && Math.abs(level.price - expected) <= Math.max(1, Math.abs(expected)) * 1e-12;
					}))) {
						if (strict) throw new Error("斐波那契几何无效");
						continue;
					}
					const points = [cmd.from, cmd.to].map((p) => ({
						timestamp: p.time * 1e3,
						value: p.price
					}));
					for (const level of cmd.levels) points.push({
						timestamp: cmd.from.time * 1e3,
						value: level.price
					}, {
						timestamp: cmd.to.time * 1e3,
						value: level.price
					});
					const created = kchart.createOverlay({
						name: "ftvAgentFibonacci",
						id: cmd.id,
						groupId: "agentFibonacci",
						paneId: "candle_pane",
						lock: true,
						onClick: () => {
							drawingSelect(cmd.id);
							return true;
						},
						onRightClick: (event) => {
							event.preventDefault();
							return true;
						},
						points,
						extendData: {
							label: cmd.label || "",
							colorName: cmd.color || "info",
							levels: cmd.levels
						}
					});
					if (strict && !created) throw new Error("斐波那契对象创建失败");
				}
			}
			function drawAgentPolylineCommands(commands, strict = false) {
				if (!kchart) return;
				kchart.removeOverlay({ groupId: "agentPolylines" });
				const times = new Set(currentCandles.map((row) => Number(row.time)));
				for (const cmd of commands || []) {
					if (cmd?.type !== "DRAW_AGENT_POLYLINE" || cmd.interval !== currentInterval) continue;
					const labels = /* @__PURE__ */ new Set();
					if (!(Array.isArray(cmd.points) && cmd.points.length >= 2 && cmd.points.length <= 8 && cmd.points.every((p, i) => {
						if (typeof p?.label !== "string" || !p.label.length || [...p.label].length > 16 || p.label !== p.label.trim() || /[\x00-\x1f]/.test(p.label) || labels.has(p.label) || !Number.isSafeInteger(p.time) || p.time <= 0 || typeof p.price !== "number" || !Number.isFinite(p.price) || p.price <= 0 || i > 0 && p.time <= cmd.points[i - 1].time) return false;
						labels.add(p.label);
						return true;
					}))) {
						if (strict) throw new Error("标注折线锚点无效");
						continue;
					}
					if (cmd.points.some((p) => !times.has(p.time))) continue;
					const created = kchart.createOverlay({
						name: "ftvAgentPolyline",
						id: cmd.id,
						groupId: "agentPolylines",
						paneId: "candle_pane",
						lock: true,
						onClick: () => {
							drawingSelect(cmd.id);
							return true;
						},
						onRightClick: (event) => {
							event.preventDefault();
							return true;
						},
						points: cmd.points.map((p) => ({
							timestamp: p.time * 1e3,
							value: p.price
						})),
						extendData: {
							label: cmd.label || "",
							colorName: cmd.color || "info",
							pointLabels: cmd.points.map((p) => p.label)
						}
					});
					if (strict && !created) throw new Error("标注折线对象创建失败");
				}
			}
			function drawAgentAnnotationCommands(commands, strict = false) {
				if (!kchart) return;
				kchart.removeOverlay({ groupId: "agentAnnotations" });
				const times = new Set(currentCandles.map((row) => Number(row.time)));
				for (const cmd of commands || []) {
					if (cmd?.type !== "DRAW_AGENT_ANNOTATION" || cmd.interval !== currentInterval) continue;
					if (!([
						"text_annotation",
						"number_annotation",
						"icon_annotation"
					].includes(cmd.kind) && typeof cmd.id === "string" && cmd.id.length > 0 && Number.isSafeInteger(cmd.time) && cmd.time > 0 && times.has(cmd.time) && typeof cmd.price === "number" && Number.isFinite(cmd.price) && cmd.price > 0 && (cmd.kind === "text_annotation" ? typeof cmd.text === "string" && cmd.text.trim().length > 0 : cmd.kind === "number_annotation" ? typeof cmd.value === "number" && Number.isFinite(cmd.value) : [
						"arrow_up",
						"arrow_down",
						"diamond"
					].includes(cmd.icon)))) {
						if (strict) throw new Error("标注无效");
						continue;
					}
					const display = cmd.kind === "text_annotation" ? cmd.text : cmd.kind === "number_annotation" ? String(cmd.value) : "";
					const created = kchart.createOverlay({
						name: "ftvAgentAnnotation",
						id: cmd.id,
						groupId: "agentAnnotations",
						paneId: "candle_pane",
						lock: true,
						onClick: () => {
							drawingSelect(cmd.id);
							return true;
						},
						onRightClick: (event) => {
							event.preventDefault();
							return true;
						},
						points: [{
							timestamp: cmd.time * 1e3,
							value: cmd.price
						}],
						extendData: {
							label: cmd.label || "",
							text: display,
							annotationKind: cmd.kind,
							annotationIcon: cmd.kind === "icon_annotation" ? cmd.icon : void 0,
							colorName: cmd.color || "info"
						}
					});
					if (strict && !created) throw new Error("标注对象创建失败");
				}
			}
			function candleSequenceHash(rows) {
				const bytes = /* @__PURE__ */ new DataView(/* @__PURE__ */ new ArrayBuffer(8));
				let hash = 14695981039346656037n;
				for (const row of rows) for (const key of [
					"time",
					"open",
					"high",
					"low",
					"close",
					"volume"
				]) {
					const value = row?.[key];
					if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("K线数据无效");
					bytes.setFloat64(0, value, false);
					for (let i = 0; i < 8; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(bytes.getUint8(i))) * 1099511628211n);
				}
				return hash.toString(16).padStart(16, "0");
			}
			function drawAgentSeriesLineCommands(commands, strict = false) {
				if (!kchart) return;
				for (const name of activeAgentSeriesIndicators) {
					try {
						kchart.removeIndicator({ name });
					} catch {}
					try {
						kchart.removeIndicator("candle_pane", name);
					} catch {}
				}
				activeAgentSeriesIndicators.clear();
				agentSeriesRegistry.clear();
				const allSeries = (commands || []).filter((cmd) => cmd?.type === "DRAW_AGENT_SERIES_LINE");
				if (allSeries.length > 8) {
					if (strict) throw new Error("序列线数量超限");
					return;
				}
				const series = allSeries.filter((cmd) => cmd.interval === currentInterval).sort((a, b) => a.id.localeCompare(b.id));
				for (const [index, cmd] of series.entries()) {
					if (!(cmd.interval === currentInterval && cmd.bar_count === currentCandles.length && (!cmd.row_hash || cmd.row_hash === candleSequenceHash(currentCandles)) && Array.isArray(cmd.values) && cmd.values.length === currentCandles.length && cmd.values.some((v) => v !== null) && cmd.values.every((v) => v === null || typeof v === "number" && Number.isFinite(v) && v > 0) && /^[a-f0-9]{64}$/.test(cmd.series_hash) && [
						"info",
						"warning",
						"success",
						"danger"
					].includes(cmd.color))) {
						if (strict) throw new Error("序列线与当前K线未对齐");
						continue;
					}
					const name = `ftvAgentSeries${index}_${cmd.color}`;
					if (!registeredAgentSeriesIndicators.has(name)) {
						const palette = cmd.color;
						window.klinecharts.registerIndicator({
							name,
							shortName: "AI线",
							series: "price",
							precision: 2,
							createTooltipDataSource: () => ({
								name: "",
								calcParamsText: "",
								values: []
							}),
							calc: (dataList, indicator) => {
								const map = indicator?.extendData?.map || {};
								return (dataList || []).map((row) => Number.isFinite(map[row.timestamp]) ? { value: map[row.timestamp] } : {});
							},
							figures: [{
								key: "value",
								title: "",
								type: "line",
								attrs: (params) => {
									const cur = params?.coordinate?.current, next = params?.coordinate?.next;
									if (!cur || !next || !Number.isFinite(cur.value) || !Number.isFinite(next.value)) return null;
									return { coordinates: [{
										x: cur.x,
										y: cur.value
									}, {
										x: next.x,
										y: next.value
									}] };
								},
								styles: () => ({
									color: colorFor(palette),
									size: 1.7
								})
							}]
						});
						registeredAgentSeriesIndicators.add(name);
					}
					const map = {};
					cmd.values.forEach((value, bar) => {
						if (value !== null) map[Number(currentCandles[bar].time) * 1e3] = value;
					});
					try {
						if (kchart.createIndicator({
							name,
							extendData: { map }
						}, true, { id: "candle_pane" }) === false) throw new Error("序列线指标注册失败");
						activeAgentSeriesIndicators.add(name);
						agentSeriesRegistry.set(cmd.id, cmd.series_hash);
					} catch (error) {
						if (strict) throw error;
						console.warn("agent series", error);
					}
				}
				kchart.__dshSeriesLineRegistry = agentSeriesRegistry;
			}
			function drawAgentPriceBandCommands(commands, strict = false) {
				if (!kchart) return;
				for (const name of activeAgentBandIndicators) {
					try {
						kchart.removeIndicator({ name });
					} catch {}
					try {
						kchart.removeIndicator("candle_pane", name);
					} catch {}
				}
				activeAgentBandIndicators.clear();
				agentBandRegistry.clear();
				const allBands = (commands || []).filter((cmd) => cmd?.type === "DRAW_AGENT_PRICE_BAND");
				if (allBands.length > 4) {
					if (strict) throw new Error("带状对象数量超限");
					return;
				}
				const bands = allBands.filter((cmd) => cmd.interval === currentInterval).sort((a, b) => a.id.localeCompare(b.id));
				for (const [index, cmd] of bands.entries()) {
					const boll = cmd.upper_source?.kind === "bbands";
					if (!(cmd.bar_count === currentCandles.length && currentCandles.length <= 4e3 && (!cmd.row_hash || cmd.row_hash === candleSequenceHash(currentCandles)) && Array.isArray(cmd.upper_values) && Array.isArray(cmd.lower_values) && cmd.upper_values.length === currentCandles.length && cmd.lower_values.length === currentCandles.length && boll === (cmd.lower_source?.kind === "bbands") && (boll ? Array.isArray(cmd.middle_values) && cmd.middle_values.length === currentCandles.length : cmd.middle_values === void 0) && cmd.upper_values.some((value) => value !== null) && cmd.upper_values.every((upper, bar) => {
						const lower = cmd.lower_values[bar], middle = boll ? cmd.middle_values[bar] : null;
						return upper === null && lower === null && middle === null || typeof upper === "number" && typeof lower === "number" && Number.isFinite(upper) && Number.isFinite(lower) && lower > 0 && upper > lower && (!boll || typeof middle === "number" && Number.isFinite(middle) && lower < middle && middle < upper);
					}) && /^[a-f0-9]{64}$/.test(cmd.band_hash) && [
						"info",
						"warning",
						"success",
						"danger"
					].includes(cmd.color))) {
						if (strict) throw new Error("带状对象与当前K线未对齐");
						continue;
					}
					const name = `ftvAgentBand${index}_${cmd.color}${boll ? "_boll" : ""}`;
					if (!registeredAgentBandIndicators.has(name)) {
						const palette = cmd.color;
						const edges = (params, field) => {
							const cur = params?.coordinate?.current, next = params?.coordinate?.next;
							if (!cur || !next || !Number.isFinite(cur[field]) || !Number.isFinite(next[field])) return null;
							return { coordinates: [{
								x: cur.x,
								y: cur[field]
							}, {
								x: next.x,
								y: next[field]
							}] };
						};
						window.klinecharts.registerIndicator({
							name,
							shortName: "AI带",
							series: "price",
							precision: 2,
							createTooltipDataSource: () => ({
								name: "",
								calcParamsText: "",
								values: []
							}),
							calc: (dataList, indicator) => {
								const map = indicator?.extendData?.map || {};
								return (dataList || []).map((row) => map[row.timestamp] || {});
							},
							figures: [
								{
									key: "upper",
									title: "",
									type: "polygon",
									attrs: (params) => {
										const cur = params?.coordinate?.current, next = params?.coordinate?.next;
										if (!cur || !next || ![
											cur.upper,
											cur.lower,
											next.upper,
											next.lower
										].every(Number.isFinite)) return null;
										return { coordinates: [
											{
												x: cur.x,
												y: cur.upper
											},
											{
												x: next.x,
												y: next.upper
											},
											{
												x: next.x,
												y: next.lower
											},
											{
												x: cur.x,
												y: cur.lower
											}
										] };
									},
									styles: () => ({
										style: "fill",
										color: `${colorFor(palette)}24`,
										borderSize: 0
									})
								},
								{
									key: "upper",
									title: "",
									type: "line",
									attrs: (params) => edges(params, "upper"),
									styles: () => ({
										color: colorFor(palette),
										size: 1.1
									})
								},
								{
									key: "lower",
									title: "",
									type: "line",
									attrs: (params) => edges(params, "lower"),
									styles: () => ({
										color: colorFor(palette),
										size: 1.1
									})
								},
								...boll ? [{
									key: "middle",
									title: "",
									type: "line",
									attrs: (params) => edges(params, "middle"),
									styles: () => ({
										color: colorFor(palette),
										size: 1.6
									})
								}] : []
							]
						});
						registeredAgentBandIndicators.add(name);
					}
					const map = {};
					cmd.upper_values.forEach((upper, bar) => {
						if (upper !== null) map[Number(currentCandles[bar].time) * 1e3] = {
							upper,
							lower: cmd.lower_values[bar],
							...boll ? { middle: cmd.middle_values[bar] } : {}
						};
					});
					try {
						if (kchart.createIndicator({
							name,
							extendData: { map }
						}, true, { id: "candle_pane" }) === false) throw new Error("带状指标注册失败");
						activeAgentBandIndicators.add(name);
						agentBandRegistry.set(cmd.id, cmd.band_hash);
					} catch (error) {
						if (strict) throw error;
						console.warn("agent band", error);
					}
				}
				kchart.__dshPriceBandRegistry = agentBandRegistry;
			}
			function drawAgentPriceStickCommands(commands, strict = false) {
				if (!kchart) return;
				for (const name of activeAgentStickIndicators) {
					try {
						kchart.removeIndicator({ name });
					} catch {}
					try {
						kchart.removeIndicator("candle_pane", name);
					} catch {}
				}
				activeAgentStickIndicators.clear();
				agentStickRegistry.clear();
				const allSticks = (commands || []).filter((cmd) => cmd?.type === "DRAW_AGENT_PRICE_STICKS");
				if (allSticks.length > 4) {
					if (strict) throw new Error("柱线对象数量超限");
					return;
				}
				const sticks = allSticks.filter((cmd) => cmd.interval === currentInterval).sort((a, b) => a.id.localeCompare(b.id));
				for (const [index, cmd] of sticks.entries()) {
					if (!(cmd.bar_count === currentCandles.length && currentCandles.length <= 4e3 && (!cmd.row_hash || cmd.row_hash === candleSequenceHash(currentCandles)) && Array.isArray(cmd.start_values) && Array.isArray(cmd.end_values) && cmd.start_values.length === currentCandles.length && cmd.end_values.length === currentCandles.length && cmd.start_values.some((value) => value !== null) && cmd.start_values.every((start, bar) => {
						const end = cmd.end_values[bar];
						return start === null && end === null || typeof start === "number" && typeof end === "number" && Number.isFinite(start) && Number.isFinite(end) && start > 0 && end > 0 && start !== end;
					}) && /^[a-f0-9]{64}$/.test(cmd.sticks_hash) && [
						"info",
						"warning",
						"success",
						"danger"
					].includes(cmd.color))) {
						if (strict) throw new Error("柱线对象与当前K线未对齐");
						continue;
					}
					const name = `ftvAgentSticks${index}_${cmd.color}`;
					if (!registeredAgentStickIndicators.has(name)) {
						const palette = cmd.color;
						window.klinecharts.registerIndicator({
							name,
							shortName: "AI柱",
							series: "price",
							precision: 2,
							createTooltipDataSource: () => ({
								name: "",
								calcParamsText: "",
								values: []
							}),
							calc: (dataList, indicator) => {
								const map = indicator?.extendData?.map || {};
								return (dataList || []).map((row) => map[row.timestamp] || {});
							},
							figures: [{
								key: "start",
								title: "",
								type: "line"
							}, {
								key: "end",
								title: "",
								type: "line"
							}],
							draw: ({ ctx, indicator, visibleRange, xAxis, yAxis }) => {
								const values = indicator?.result || [];
								const from = Math.max(0, Math.floor(Number(visibleRange?.from) || 0));
								const to = Math.min(values.length, Math.ceil(Number(visibleRange?.to) || values.length));
								ctx.beginPath();
								for (let bar = from; bar < to; bar++) {
									const start = values[bar]?.start, end = values[bar]?.end;
									if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
									const x = xAxis.convertToPixel(bar);
									const yStart = yAxis.convertToPixel(start), yEnd = yAxis.convertToPixel(end);
									if (![
										x,
										yStart,
										yEnd
									].every(Number.isFinite)) continue;
									ctx.moveTo(x, yStart);
									ctx.lineTo(x, yEnd);
								}
								ctx.strokeStyle = colorFor(palette);
								ctx.lineWidth = 2;
								ctx.lineCap = "butt";
								ctx.stroke();
								return true;
							}
						});
						registeredAgentStickIndicators.add(name);
					}
					const map = {};
					cmd.start_values.forEach((start, bar) => {
						if (start !== null) map[Number(currentCandles[bar].time) * 1e3] = {
							start,
							end: cmd.end_values[bar]
						};
					});
					try {
						if (kchart.createIndicator({
							name,
							extendData: { map }
						}, true, { id: "candle_pane" }) === false) throw new Error("柱线指标注册失败");
						activeAgentStickIndicators.add(name);
						agentStickRegistry.set(cmd.id, cmd.sticks_hash);
					} catch (error) {
						if (strict) throw error;
						console.warn("agent sticks", error);
					}
				}
				kchart.__dshPriceSticksRegistry = agentStickRegistry;
			}
			function drawAgentPatternGroupCommands(commands, strict = false) {
				if (!kchart) return;
				kchart.removeOverlay({ groupId: "agentPatternGroups" });
				patternGroupRegistry.clear();
				const candlesByTime = new Map(currentCandles.map((row) => [Number(row.time), row]));
				const times = new Set(candlesByTime.keys());
				const groups = (commands || []).filter((cmd) => ["DRAW_AGENT_PRICE_PATTERN", "DRAW_AGENT_NINE_COUNT"].includes(cmd?.type));
				if (groups.filter((cmd) => cmd.type === "DRAW_AGENT_PRICE_PATTERN").length > 20 || groups.filter((cmd) => cmd.type === "DRAW_AGENT_NINE_COUNT").length > 1) {
					if (strict) throw new Error("形态与九转对象数量超限");
					return;
				}
				for (const cmd of groups) {
					if (cmd.interval !== currentInterval) continue;
					let points = [], ex = {
						label: cmd.label || "",
						colorName: cmd.color || "info"
					};
					if (cmd.type === "DRAW_AGENT_NINE_COUNT") {
						const marks = cmd.marks || [];
						if (!Array.isArray(marks) || marks.length > 240 || marks.some((m) => !times.has(Number(m.time)) || !["up", "down"].includes(m.direction) || !Number.isFinite(m.price))) continue;
						points = marks.map((m) => {
							const row = candlesByTime.get(Number(m.time));
							return {
								timestamp: Number(m.time) * 1e3,
								value: Number(m.direction === "up" ? row.high : row.low)
							};
						});
						ex = {
							...ex,
							groupKind: "nine_count",
							marks
						};
					} else {
						const p = cmd.pattern;
						if (!p || !Array.isArray(p.anchors) || p.anchors.some((a) => !times.has(a.time))) continue;
						if (p.type === "platform") {
							if (!times.has(p.box?.start_time) || !times.has(p.box?.end_time)) continue;
							points = [{
								timestamp: p.box.start_time * 1e3,
								value: p.box.upper_price
							}, {
								timestamp: p.box.end_time * 1e3,
								value: p.box.lower_price
							}];
							const confirmed = currentCandles.find((row) => Number(row.time) === Number(p.confirmed_at));
							if (confirmed) points.push({
								timestamp: Number(confirmed.time) * 1e3,
								value: Number(confirmed.close)
							});
							const invalidated = p.status === "breakout_failed" ? currentCandles.find((row) => Number(row.time) === Number(p.invalidated_at)) : null;
							if (invalidated && confirmed) points.push({
								timestamp: Number(invalidated.time) * 1e3,
								value: Number(invalidated.close)
							});
							ex = {
								...ex,
								platform: true,
								confirmedAt: confirmed ? Number(p.confirmed_at) : null,
								invalidatedAt: invalidated ? Number(p.invalidated_at) : null,
								breakDirection: p.break_direction
							};
							if (["candidate", "pending_confirmation"].includes(p.status)) {
								const asOf = currentCandles.find((row) => Number(row.time) === Number(p.as_of || cmd.as_of));
								if (asOf && Number(asOf.time) > Number(p.box.end_time)) {
									ex.boundaryEndIndex = points.length;
									points.push({
										timestamp: Number(asOf.time) * 1e3,
										value: Number(p.box.upper_price)
									});
								}
							}
						} else {
							const anchors = p.anchors;
							points = anchors.map((a) => ({
								timestamp: a.time * 1e3,
								value: a.price
							}));
							const endTime = Number(p.invalidated_at || p.confirmed_at || p.as_of);
							const endRow = currentCandles.find((row) => Number(row.time) === endTime);
							const neckEndTime = endRow && endTime > anchors.at(-1).time ? endTime : anchors.at(-1).time;
							if (p.neckline?.type === "horizontal") points.push({
								timestamp: anchors[0].time * 1e3,
								value: p.neckline.price
							}, {
								timestamp: neckEndTime * 1e3,
								value: p.neckline.price
							});
							else if (p.neckline?.type === "sloped") {
								const from = p.neckline.from, to = p.neckline.to;
								const fromIndex = currentCandles.findIndex((row) => Number(row.time) === Number(from.time));
								const toIndex = currentCandles.findIndex((row) => Number(row.time) === Number(to.time));
								const endIndex = endRow ? currentCandles.findIndex((row) => Number(row.time) === endTime) : -1;
								const extend = fromIndex >= 0 && toIndex > fromIndex && endIndex > toIndex;
								const price = extend ? Number(from.price) + (Number(to.price) - Number(from.price)) * (endIndex - fromIndex) / (toIndex - fromIndex) : Number(to.price);
								points.push({
									timestamp: Number(from.time) * 1e3,
									value: Number(from.price)
								}, {
									timestamp: extend ? endTime * 1e3 : Number(to.time) * 1e3,
									value: price
								});
							}
							ex = {
								...ex,
								anchorCount: anchors.length,
								patternType: p.type,
								anchorSides: anchors.map((anchor) => anchor.side),
								anchorLabels: anchors.length === 5 ? [
									"左肩",
									"",
									"头",
									"",
									"右肩"
								] : p.type === "double_bottom" ? [
									"底1",
									"颈",
									"底2"
								] : [
									"顶1",
									"颈",
									"顶2"
								]
							};
							if (["double_bottom", "double_top"].includes(p.type)) {
								const firstIndex = currentCandles.findIndex((row) => Number(row.time) === Number(anchors[0].time));
								const edge = (firstIndex > 0 ? currentCandles.slice(Math.max(0, firstIndex - 20), firstIndex) : []).reduce((best, row) => !best || (p.type === "double_bottom" ? Number(row.high) > Number(best.high) : Number(row.low) < Number(best.low)) ? row : best, null);
								if (edge) {
									ex.contextBeforeIndex = points.length;
									points.push({
										timestamp: Number(edge.time) * 1e3,
										value: Number(p.type === "double_bottom" ? edge.high : edge.low)
									});
								}
							}
							const confirmed = currentCandles.find((row) => Number(row.time) === Number(p.confirmed_at));
							if (p.confirmed_at && confirmed && Number.isFinite(Number(confirmed.close))) {
								ex.confirmedAt = Number(p.confirmed_at);
								ex.confirmedIndex = points.length;
								ex.breakDirection = p.break_direction;
								points.push({
									timestamp: Number(confirmed.time) * 1e3,
									value: Number(confirmed.close)
								});
							}
						}
						ex.status = {
							candidate: "候选",
							pending_confirmation: "待确认",
							price_confirmed: "价格突破已确认",
							structurally_invalid: "结构失效",
							breakout_failed: "突破失效",
							expired: "候选过期"
						}[p.status] || "";
					}
					if (!points.length || !/^[a-f0-9]{64}$/.test(cmd.geometry_hash)) {
						if (strict) throw new Error("组对象几何无效");
						continue;
					}
					const created = kchart.createOverlay({
						name: "ftvPatternGroup",
						id: cmd.id,
						groupId: "agentPatternGroups",
						paneId: "candle_pane",
						lock: true,
						onClick: () => {
							drawingSelect(cmd.id);
							return true;
						},
						onRightClick: (event) => {
							event.preventDefault();
							return true;
						},
						points,
						extendData: ex
					});
					if (strict && !created) throw new Error("组对象绘制失败");
					if (created) patternGroupRegistry.set(cmd.id, cmd.geometry_hash);
				}
				kchart.__dshPatternGroupRegistry = patternGroupRegistry;
			}
			let pendingLiveDrawingPayload = null;
			let pendingLiveSource = null;
			let liveSourceStatus = null;
			const SOURCE_STATUS_COPY = {
				zh: {
					not_checked: "绘图来源尚未核对。可重新核对当前图；不会重新取行情或重发绘图。",
					chart_not_ready: "等待当前图表就绪后核对绘图来源。",
					client_unsupported: "当前网页不支持安全续画，请更新或重新加载插件网页。",
					view_inactive: "请回到当前对话的活动图表后继续。",
					ambiguous_views: "有多个活动图表，请只保留一个活动视图后继续。",
					source_missing: "当前图缺少可核对来源，请在本对话重新打开所需图表；不会自动取数。",
					source_unavailable: "当前图来源不可用，请在本对话重新打开所需图表；不会借用旧图。",
					source_owner_mismatch: "来源不属于当前运行实例，请在本对话重新打开图表；不能沿用旧图修改。",
					source_unconfirmed: "当前来源尚未确认，请先在对话中查询上次绘图状态；不要重复提交。",
					source_metadata_unknown: "周期、复权或分钟粒度不明确，请检查图表设置后再核对。",
					source_limit_exceeded: "当前加载超过4000根，请缩小范围后再核对。",
					drawing_pending: "绘图正在等待确认，暂不衔接来源。请先查询本次绘图状态，不要重复提交。",
					drawing_outcome_unknown: "上次绘图结果尚不确定，已暂停来源衔接。请先在对话中查询状态，不要重发绘图。",
					source_snapshot_mismatch: "当前图与原来源不一致，暂不能安全续画。请重新核对当前图。",
					source_payload_invalid: "当前来源数据未通过核对，本次核对未执行绘图。可重新核对；持续失败请反馈问题。",
					source_handoff_pending: "正在准备图表…",
					source_handoff_rejected: "核对期间视图已变化或确认已失效，未确认来源。请稳定视图后重新核对。",
					source_matches_view: "图表已就绪。",
					context_transport_unavailable: "当前图上报连接暂不可用，未确认来源。可重新核对；不要重复提交绘图。",
					source_handoff_unavailable: "来源衔接暂未完成，未确认新来源。可重新核对；持续失败请反馈问题。"
				},
				en: {
					not_checked: "Drawing source not checked. Recheck the current chart; no quote refetch or drawing resend.",
					chart_not_ready: "Waiting for the current chart before checking its drawing source.",
					client_unsupported: "This page does not support guarded drawing. Update or reload the plugin page.",
					view_inactive: "Return to this conversation's active chart to continue.",
					ambiguous_views: "Multiple active charts. Keep one active view before continuing.",
					source_missing: "No checkable source. Reopen the intended chart in this conversation; no automatic data fetch.",
					source_unavailable: "Source unavailable. Reopen the intended chart in this conversation; no older-chart fallback.",
					source_owner_mismatch: "Source belongs to another running instance. Reopen the chart here; old charts cannot be edited.",
					source_unconfirmed: "Source not confirmed. Ask in chat to check the last drawing status; do not submit it again.",
					source_metadata_unknown: "Period, adjustment or minute size is unknown. Check chart settings before rechecking.",
					source_limit_exceeded: "More than 4000 loaded bars. Reduce the range before rechecking.",
					drawing_pending: "Drawing awaits confirmation; source handoff is paused. Check its status, do not resubmit.",
					drawing_outcome_unknown: "Last drawing outcome is uncertain; source handoff is paused. Ask in chat to check its status, do not resend.",
					source_snapshot_mismatch: "Current chart differs from its source. Recheck before continuing guarded drawing.",
					source_payload_invalid: "Source validation failed; this check did not draw. Recheck, or report persistent failure.",
					source_handoff_pending: "Preparing chart…",
					source_handoff_rejected: "View changed or confirmation expired during checking. Keep the view stable and recheck.",
					source_matches_view: "Chart ready.",
					context_transport_unavailable: "Chart reporting connection unavailable; source not confirmed. Recheck, do not resubmit drawings.",
					source_handoff_unavailable: "Source handoff incomplete; new source not confirmed. Recheck, or report persistent failure."
				}
			};
			function renderLiveSourceStatus(status) {
				if (window.__DSH_KLINE_DISPOSED__) return;
				liveSourceStatus = status;
				const box = document.getElementById("sourceHandoffStatus"), label = document.getElementById("sourceHandoffText"), button = document.getElementById("sourceHandoffRetry");
				if (!box || !label || !button) return;
				const copy = SOURCE_STATUS_COPY[viewLanguage] || SOURCE_STATUS_COPY.zh;
				const reason = Object.hasOwn(copy, status?.reason) ? status.reason : "not_checked";
				box.hidden = reason === "chart_not_ready" || reason === "source_matches_view";
				box.dataset.phase = [
					"checking",
					"aligned",
					"blocked"
				].includes(status?.phase) ? status.phase : "not_checked";
				label.textContent = copy[reason];
				button.textContent = viewLanguage === "zh" ? "重新核对当前图" : "Recheck current chart";
				button.hidden = status?.next_action !== "retry_observation" || typeof window.__DSH_KLINE_RETRY_SOURCE__ !== "function";
				button.onclick = () => {
					renderLiveSourceStatus({
						phase: "checking",
						reason: "source_handoff_pending",
						next_action: "wait_for_report"
					});
					window.__DSH_KLINE_RETRY_SOURCE__?.();
				};
			}
			function captureLiveChartSource() {
				const state = captureChartContext(lastChartPayload?._live_chart_session);
				if (state.state !== "ready" || !lastChartPayload?.local_render || lastChartPayload?._live_application_pending) return null;
				return {
					...lastChartPayload,
					interval: state.interval,
					interval_value: state.interval_value,
					adjust: state.adjust
				};
			}
			function bindLiveChartSource(token, previous) {
				if (window.__DSH_KLINE_DISPOSED__ || !lastChartPayload || lastChartPayload._live_application_pending || pendingLiveSource) throw new Error("当前图来源绑定尚未就绪");
				pendingLiveSource = {
					token,
					previous
				};
				lastChartPayload = {
					...lastChartPayload,
					_live_chart_session: token,
					_live_application_pending: true
				};
			}
			function confirmLiveChartSource(token, confirmed) {
				if (!pendingLiveSource || pendingLiveSource.token !== token) return;
				if (lastChartPayload?._live_chart_session === token) {
					lastChartPayload = {
						...lastChartPayload,
						_live_chart_session: confirmed ? token : pendingLiveSource.previous,
						_live_application_pending: false
					};
					if (confirmed && !window.__DSH_KLINE_DISPOSED__) {
						rememberWorkspaceTab(lastChartPayload);
						window.__DSH_KLINE_SAVE_VIEW__?.({
							...lastChartPayload,
							local_render: false,
							indicators_explicit: false
						});
					}
				}
				pendingLiveSource = null;
			}
			function applyLiveDrawingCommands(candidate, token) {
				const ai = /* @__PURE__ */ new Set([
					"DRAW_HORIZONTAL_LINE",
					"DRAW_AGENT_TREND_LINE",
					"DRAW_AGENT_CHANNEL",
					"DRAW_AGENT_RECTANGLE",
					"DRAW_AGENT_FIBONACCI",
					"DRAW_AGENT_POLYLINE",
					"DRAW_AGENT_ANNOTATION",
					"DRAW_AGENT_SERIES_LINE",
					"DRAW_AGENT_PRICE_BAND",
					"DRAW_AGENT_PRICE_STICKS",
					"DRAW_AGENT_PRICE_PATTERN",
					"DRAW_AGENT_NINE_COUNT"
				]);
				const previous = lastChartPayload;
				const previousSelection = drawingInteraction.selected;
				const redraw = (commands) => {
					drawAgentRectangleCommands(commands, true);
					drawHorizontalLineCommands(commands, true);
					drawAgentTrendLineCommands(commands, true);
					drawAgentChannelCommands(commands, true);
					drawAgentFibonacciCommands(commands, true);
					drawAgentPolylineCommands(commands, true);
					drawAgentAnnotationCommands(commands, true);
					drawAgentSeriesLineCommands(commands, true);
					drawAgentPriceBandCommands(commands, true);
					drawAgentPriceStickCommands(commands, true);
					drawAgentPatternGroupCommands(commands, true);
				};
				if (!kchart || !previous || openingSymbol || candidate.symbol !== currentSymbol || !Array.isArray(candidate.chartCommands) || candidate.chartCommands.some((c) => !ai.has(c.type))) {
					const error = /* @__PURE__ */ new Error("当前图无法安全应用绘图指令");
					error.rolledBack = true;
					throw error;
				}
				const merged = {
					...previous,
					_live_chart_session: token,
					_live_application_pending: true,
					chartCommands: [...previous.chartCommands.filter((c) => !ai.has(c.type)), ...candidate.chartCommands]
				};
				try {
					redraw(merged.chartCommands);
					lastChartPayload = merged;
					if (drawingInteraction.selected && !merged.chartCommands.some((c) => c.id === drawingInteraction.selected.id)) drawingInteraction.selected = null;
					rememberAnalysisCommands(merged);
					pendingLiveDrawingPayload = merged;
					drawingInteraction.pending = {
						token,
						key: drawingInteractionKey(),
						event: candidate.drawing_history_event || null,
						focusIds: candidate.drawing_focus_ids || []
					};
					window.requestAnimationFrame?.(() => finishPendingDrawingFocus(merged));
					try {
						return window.__DSH_KLINE_DRAWING_FEEDBACK__?.(merged, previous.chartCommands, "applied");
					} catch {
						return {
							report_status: "invalid",
							items: []
						};
					}
				} catch (error) {
					lastChartPayload = previous;
					drawingInteraction.selected = previousSelection;
					rememberAnalysisCommands(previous);
					try {
						redraw(previous.chartCommands);
						error.rolledBack = true;
					} catch {
						error.rolledBack = false;
					}
					try {
						error.drawing_feedback = window.__DSH_KLINE_DRAWING_FEEDBACK__?.(merged, previous.chartCommands, error.rolledBack ? "rolled_back" : "rollback_unknown");
					} catch {}
					throw error;
				}
			}
			function confirmLiveDrawingApplication(token) {
				if (window.__DSH_KLINE_DISPOSED__) return;
				const next = pendingLiveDrawingPayload;
				if (!next || next._live_chart_session !== token) return;
				next._live_application_pending = false;
				if (lastChartPayload?._live_chart_session === token && lastChartPayload.symbol === next.symbol) {
					lastChartPayload = {
						...lastChartPayload,
						_live_application_pending: false
					};
					rememberWorkspaceTab(lastChartPayload);
					window.__DSH_KLINE_SAVE_VIEW__?.({
						...lastChartPayload,
						local_render: false,
						indicators_explicit: false
					});
				}
				pendingLiveDrawingPayload = null;
				if (drawingInteraction.pending?.token === token) {
					drawingRecordApplication(drawingInteraction.pending);
					drawingInteraction.pending = null;
				}
				renderDrawingInteraction();
			}
			const drawingInteraction = {
				selected: null,
				editingId: null,
				drag: null,
				busy: false,
				histories: /* @__PURE__ */ new Map(),
				pending: null,
				rowsRef: null,
				rowsHash: null
			};
			function drawingInteractionKey() {
				if (drawingInteraction.rowsRef !== currentCandles) {
					drawingInteraction.rowsRef = currentCandles;
					drawingInteraction.rowsHash = typeof candleSequenceHash === "function" ? candleSequenceHash(currentCandles) : JSON.stringify(currentCandles);
				}
				const meta = lastChartPayload?.data_meta || lastChartPayload?.dataMeta || {};
				const provenance = [
					meta.source,
					meta.provider,
					meta.volume_unit,
					meta.volume_adjustment,
					meta.price_adjustment,
					meta.timestamp_convention
				];
				return JSON.stringify([
					currentSymbol,
					currentInterval,
					typeof currentAdjust === "string" ? currentAdjust : null,
					window.__DSH_KLINE_OBSERVATION__?.context_ref,
					drawingInteraction.rowsHash,
					typeof sourceCandleIntervalValue === "undefined" ? null : sourceCandleIntervalValue,
					typeof sourceCandleInterval === "undefined" ? null : sourceCandleInterval,
					provenance
				]);
			}
			function drawingSelectedCommand() {
				if (drawingInteraction.selected?.key !== drawingInteractionKey()) return null;
				return lastChartPayload?.chartCommands?.find((c) => c.id === drawingInteraction.selected.id && (!c.interval || c.interval === currentInterval)) || null;
			}
			function drawingSelect(id) {
				if (drawingInteraction.busy || drawingInteraction.drag) return;
				if (!lastChartPayload?.chartCommands?.find((c) => c.id === id)) return;
				drawingInteraction.selected = {
					id,
					key: drawingInteractionKey()
				};
				renderDrawingInteraction();
				window.__DSH_KLINE_REPORT_CONTEXT__?.();
			}
			function drawingAnchors(command) {
				if (!command) return [];
				if (command.type === "DRAW_HORIZONTAL_LINE") {
					const range = kchart?.getVisibleRange?.();
					const index = Math.max(0, Math.min(currentCandles.length - 1, Math.floor(((range?.from || 0) + (range?.to || currentCandles.length)) / 2)));
					return [{
						time: currentCandles[index]?.time,
						price: command.price
					}];
				}
				if (command.type === "DRAW_AGENT_RECTANGLE") return [{
					time: command.start_time,
					price: command.lower_price
				}, {
					time: command.end_time,
					price: command.upper_price
				}];
				if (command.type === "DRAW_AGENT_POLYLINE") return command.points;
				if (command.type === "DRAW_AGENT_ANNOTATION") return [{
					time: command.time,
					price: command.price
				}];
				if ([
					"DRAW_AGENT_TREND_LINE",
					"DRAW_AGENT_CHANNEL",
					"DRAW_AGENT_FIBONACCI"
				].includes(command.type)) return [
					command.from,
					command.to,
					...command.parallel ? [command.parallel] : []
				];
				return [];
			}
			function drawingAnchorEdit(command, index, point) {
				const kind = DRAWING_EDIT_KINDS[command.type];
				if (!kind) throw new Error(workbenchCopy("此图形不支持拖动锚点。", "This drawing has no draggable anchors."));
				const edit = {
					kind,
					action: "update",
					object_id: command.id
				};
				if (kind === "horizontal_line") edit.price = point.price;
				else if (kind === "rectangle") {
					edit[index === 0 ? "start_time" : "end_time"] = String(point.time);
					edit[index === 0 ? "lower_price" : "upper_price"] = point.price;
				} else if (kind === "labeled_polyline") {
					edit.point_label = command.points[index].label;
					edit.point_time = String(point.time);
					edit.point_price = point.price;
				} else if (command.type === "DRAW_AGENT_ANNOTATION") {
					edit.kind = command.kind;
					edit.anchor_time = String(point.time);
					edit.anchor_price = point.price;
				} else {
					const prefix = [
						"start",
						"end",
						"parallel"
					][index];
					if (!prefix) throw new Error("Invalid anchor");
					edit[prefix + "_time"] = String(point.time);
					edit[prefix + "_price"] = point.price;
				}
				return edit;
			}
			const DRAWING_EDIT_KINDS = {
				DRAW_HORIZONTAL_LINE: "horizontal_line",
				DRAW_AGENT_TREND_LINE: "trend_line",
				DRAW_AGENT_CHANNEL: "channel",
				DRAW_AGENT_RECTANGLE: "rectangle",
				DRAW_AGENT_FIBONACCI: "fibonacci_retracement",
				DRAW_AGENT_POLYLINE: "labeled_polyline",
				DRAW_AGENT_ANNOTATION: "text_annotation",
				DRAW_AGENT_PRICE_PATTERN: "price_pattern",
				DRAW_AGENT_NINE_COUNT: "nine_count",
				DRAW_AGENT_SERIES_LINE: "series_line",
				DRAW_AGENT_PRICE_BAND: "price_band",
				DRAW_AGENT_PRICE_STICKS: "price_sticks"
			};
			function drawingHistory() {
				const key = drawingInteractionKey();
				if (!drawingInteraction.histories.has(key)) {
					if (drawingInteraction.histories.size >= 20) drawingInteraction.histories.delete(drawingInteraction.histories.keys().next().value);
					drawingInteraction.histories.set(key, {
						undo: [],
						redo: [],
						seen: /* @__PURE__ */ new Set()
					});
				}
				return drawingInteraction.histories.get(key);
			}
			function drawingRecordApplication(entry) {
				if (!entry || entry.key !== drawingInteractionKey()) return;
				const history = drawingHistory();
				if (history.seen.has(entry.token)) return;
				history.seen.add(entry.token);
				if (entry.event) {
					const source = entry.event.direction === "undo" ? history.undo : history.redo;
					const target = entry.event.direction === "undo" ? history.redo : history.undo;
					if (source.at(-1)?.session === entry.event.session) target.push(source.pop());
					else {
						history.undo = [];
						history.redo = [];
					}
				} else {
					history.undo.push({ session: entry.token });
					if (history.undo.length > 40) history.undo.shift();
					history.redo = [];
				}
				renderDrawingInteraction();
				if (!entry.event && entry.focusIds?.length) window.requestAnimationFrame?.(() => {
					if (entry.key !== drawingInteractionKey()) return;
					const times = entry.focusIds.flatMap((id) => {
						const command = lastChartPayload?.chartCommands?.find((c) => c.id === id);
						if (!command || command.type === "DRAW_HORIZONTAL_LINE") return [];
						if (command.type === "DRAW_AGENT_PRICE_PATTERN") return command.pattern?.anchors?.map((a) => a.time) || [command.pattern?.box?.start_time, command.pattern?.box?.end_time];
						if (command.type === "DRAW_AGENT_NINE_COUNT") return command.marks?.slice(-30).map((m) => m.time) || [];
						return drawingAnchors(command).map((a) => a.time);
					}).filter((time) => Number.isFinite(Number(time)));
					if (times.length) focusAutoPreview(times);
				});
			}
			function drawingInteractionMessage(message) {
				const node = document.getElementById("drawingActionStatus");
				if (node) {
					node.textContent = message;
					node.hidden = !message;
				}
			}
			async function drawingPerform(edit, message) {
				if (drawingInteraction.busy || workbenchMutationActive) return;
				drawingInteraction.busy = true;
				renderDrawingInteraction();
				try {
					const result = await workbenchApplyProposal({
						binding: await drawingFreshBinding(),
						edit
					});
					drawingInteractionMessage(message || workbenchCopy("已更新", "Updated"));
					return result;
				} catch (error) {
					if ([
						"drawing_history_binding_changed",
						"drawing_history_conflict",
						"drawing_history_unavailable"
					].includes(error.code)) {
						const history = drawingHistory();
						history.undo = [];
						history.redo = [];
					}
					drawingInteractionMessage(workbenchCopy("未完成修改：", "Change not completed: ") + error.message);
					throw error;
				} finally {
					drawingInteraction.busy = false;
					renderDrawingInteraction();
				}
			}
			async function drawingFreshBinding() {
				if (window.__DSH_KLINE_SYNC_CONTEXT__) await window.__DSH_KLINE_SYNC_CONTEXT__();
				else {
					window.__DSH_KLINE_REPORT_CONTEXT__?.();
					await sleep(150);
				}
				return workbenchCurrentBinding();
			}
			async function drawingUndoRedo(direction) {
				const history = drawingHistory();
				const entry = (direction === "undo" ? history.undo : history.redo).at(-1);
				if (!entry) return;
				await drawingPerform({
					kind: "drawing_history",
					action: "update",
					history_session: entry.session,
					history_direction: direction
				}, direction === "undo" ? workbenchCopy("已撤销", "Undone") : workbenchCopy("已重做", "Redone"));
			}
			function drawingPlotBounds() {
				const root = document.getElementById("klineChart")?.getBoundingClientRect();
				const main = kchart?.getDom?.("candle_pane", "main")?.getBoundingClientRect?.();
				const pane = kchart?.getDom?.("candle_pane", "root")?.getBoundingClientRect?.();
				return {
					left: main && root ? main.left - root.left : 0,
					right: main && root ? main.right - root.left : root?.width || 0,
					top: pane && root ? pane.top - root.top : 0,
					bottom: pane && root ? pane.bottom - root.top : root?.height || 0
				};
			}
			function renderSelectedAnchorEditor(command, busy) {
				const editor = document.getElementById("drawingAnchorEditor");
				if (!editor) return;
				const anchors = command ? drawingAnchors(command) : [];
				const shown = !!command && drawingInteraction.editingId === command.id && anchors.length > 0;
				editor.hidden = !shown;
				if (!shown) {
					editor.replaceChildren();
					delete editor.dataset.signature;
					return;
				}
				const signature = JSON.stringify([
					command.id,
					anchors,
					viewLanguage
				]);
				if (editor.dataset.signature !== signature) {
					editor.replaceChildren();
					editor.dataset.signature = signature;
					anchors.forEach((anchor, index) => {
						const label = document.createElement("label");
						const caption = document.createElement("span");
						caption.textContent = anchor.label || [
							workbenchCopy("起点", "Start"),
							workbenchCopy("终点", "End"),
							workbenchCopy("平行点", "Parallel")
						][index];
						const input = document.createElement("input");
						input.type = "number";
						input.step = "any";
						input.min = "0.000001";
						input.value = String(anchor.price);
						input.setAttribute("aria-label", `${caption.textContent} ${workbenchCopy("价格", "price")}`);
						input.addEventListener("change", () => {
							const price = Number(input.value);
							if (!Number.isFinite(price) || price <= 0) {
								input.value = String(anchor.price);
								return;
							}
							const current = drawingSelectedCommand();
							if (current?.id !== command.id) return;
							drawingPerform(drawingAnchorEdit(current, index, {
								time: anchor.time,
								price
							})).catch(() => {});
						});
						label.append(caption, input);
						editor.append(label);
					});
				}
				for (const input of editor.querySelectorAll("input")) input.disabled = busy;
			}
			function renderDrawingInteraction() {
				const layer = document.getElementById("drawingSelectionLayer");
				if (!layer) return;
				const command = drawingSelectedCommand(), history = drawingHistory();
				const busy = drawingInteraction.busy || workbenchMutationActive || !!lastChartPayload?._live_application_pending;
				const undo = document.getElementById("drawingUndo"), redo = document.getElementById("drawingRedo");
				const english = viewLanguage === "en";
				if (undo) {
					undo.disabled = busy || !history.undo.length;
					undo.title = english ? "Undo drawing (⌘/Ctrl Z)" : "撤销绘图（⌘/Ctrl Z）";
					undo.setAttribute("aria-label", undo.title);
				}
				if (redo) {
					redo.disabled = busy || !history.redo.length;
					redo.title = english ? "Redo drawing (⌘/Ctrl Shift Z)" : "重做绘图（⌘/Ctrl Shift Z）";
					redo.setAttribute("aria-label", redo.title);
				}
				const strip = document.getElementById("drawingSelectionActions");
				if (strip) strip.hidden = !command;
				if (command) {
					const hint = document.querySelector("[data-i18n=drawingDragHint]");
					if (hint) hint.hidden = !drawingAnchors(command).length;
					const name = document.getElementById("drawingSelectedName");
					if (name) name.textContent = command.label || {
						DRAW_HORIZONTAL_LINE: english ? "Horizontal line" : "水平线",
						DRAW_AGENT_CHANNEL: english ? "Channel" : "通道",
						DRAW_AGENT_POLYLINE: "ABC",
						DRAW_AGENT_TREND_LINE: english ? "Trend line" : "趋势线",
						DRAW_AGENT_FIBONACCI: english ? "Fibonacci" : "斐波那契",
						DRAW_AGENT_RECTANGLE: english ? "Range box" : "平台框"
					}[command.type] || (english ? "Drawing" : "图形");
					const editButton = document.getElementById("drawingSelectedEdit");
					if (editButton) {
						editButton.textContent = english ? "Edit" : "修改";
						editButton.disabled = busy || !drawingAnchors(command).length;
						editButton.setAttribute("aria-expanded", String(drawingInteraction.editingId === command.id));
					}
					const remove = document.getElementById("drawingSelectedDelete");
					if (remove) {
						remove.textContent = english ? "Delete" : "删除";
						remove.disabled = busy;
					}
				}
				renderSelectedAnchorEditor(command, busy);
				if (drawingInteraction.drag) return;
				layer.replaceChildren();
				if (!command || !kchart) return;
				if (!document.getElementById("klineChart")?.getBoundingClientRect()) return;
				const plot = drawingPlotBounds();
				for (const [index, anchor] of drawingAnchors(command).entries()) {
					const coordinates = kchart.convertToPixel?.([{
						timestamp: Number(anchor.time) * 1e3,
						value: Number(anchor.price)
					}], {
						paneId: "candle_pane",
						absolute: true
					});
					const p = Array.isArray(coordinates) ? coordinates[0] : coordinates;
					if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x + plot.left > plot.right || p.y < plot.top || p.y > plot.bottom) continue;
					const handle = document.createElement("button");
					handle.type = "button";
					handle.className = "drawing-anchor-handle";
					handle.style.left = p.x + plot.left + "px";
					handle.style.top = p.y + "px";
					handle.disabled = busy;
					handle.title = `${anchor.label || [
						english ? "Start" : "起点",
						english ? "End" : "终点",
						english ? "Parallel" : "平行点"
					][index]} · ${fmt(anchor.price)}`;
					handle.setAttribute("aria-label", handle.title);
					handle.dataset.anchorIndex = String(index);
					handle.addEventListener("pointerdown", (event) => drawingStartDrag(event, handle, command, index, anchor));
					layer.append(handle);
				}
			}
			function drawingStartDrag(event, handle, command, index, anchor) {
				if (event.button !== 0 || drawingInteraction.busy || workbenchMutationActive || lastChartPayload?._live_application_pending) return;
				event.preventDefault();
				event.stopPropagation();
				handle.setPointerCapture(event.pointerId);
				const drag = {
					handle,
					command,
					index,
					anchor,
					point: anchor,
					key: drawingInteractionKey(),
					source: lastChartPayload?._live_chart_session || window.__DSH_KLINE_INITIAL_CHART_SESSION__,
					changed: false
				};
				drawingInteraction.drag = drag;
				const move = (e) => {
					if (drawingInteraction.drag !== drag) return;
					const rect = document.getElementById("klineChart").getBoundingClientRect();
					const plot = drawingPlotBounds();
					const converted = kchart.convertFromPixel?.([{
						x: e.clientX - rect.left - plot.left,
						y: Math.max(plot.top, Math.min(plot.bottom - 1, e.clientY - rect.top))
					}], {
						paneId: "candle_pane",
						absolute: true
					});
					const p = Array.isArray(converted) ? converted[0] : converted;
					const indexValue = Number.isFinite(p?.dataIndex) ? Math.round(p.dataIndex) : null;
					const row = indexValue !== null ? currentCandles[indexValue] : Number.isFinite(p?.timestamp) ? nearestCandle(Math.floor(p.timestamp / 1e3)) : null;
					if (!row || !Number.isFinite(p?.value) || p.value <= 0) return;
					drag.point = {
						time: row.time,
						price: p.value
					};
					drag.changed = command.type !== "DRAW_HORIZONTAL_LINE" && drag.point.time !== anchor.time || Math.abs(drag.point.price - anchor.price) > Math.max(1, anchor.price) * 1e-10;
					const pixel = kchart.convertToPixel([{
						timestamp: row.time * 1e3,
						value: p.value
					}], {
						paneId: "candle_pane",
						absolute: true
					})[0];
					handle.style.left = pixel.x + plot.left + "px";
					handle.style.top = pixel.y + "px";
				};
				const finish = async (e) => {
					handle.removeEventListener("pointermove", move);
					handle.removeEventListener("pointerup", finish);
					handle.removeEventListener("pointercancel", cancel);
					handle.removeEventListener("lostpointercapture", cancel);
					if (drawingInteraction.drag !== drag) return;
					drawingInteraction.drag = null;
					if (e.type === "pointercancel" || !drag.changed) {
						renderDrawingInteraction();
						return;
					}
					if (drag.key !== drawingInteractionKey() || drag.source !== (lastChartPayload?._live_chart_session || window.__DSH_KLINE_INITIAL_CHART_SESSION__)) {
						drawingInteractionMessage(workbenchCopy("图表已变化，本次拖动未应用。", "The chart changed. Drag was not applied."));
						renderDrawingInteraction();
						return;
					}
					try {
						await drawingPerform(drawingAnchorEdit(command, index, drag.point));
					} catch {}
				};
				const cancel = () => finish({ type: "pointercancel" });
				drag.cancel = cancel;
				handle.addEventListener("lostpointercapture", cancel);
				handle.addEventListener("pointermove", move);
				handle.addEventListener("pointerup", finish);
				handle.addEventListener("pointercancel", cancel);
			}
			async function drawingDrawMany() {
				if (drawingInteraction.busy || workbenchMutationActive) return;
				const inputs = [...document.querySelectorAll("#drawingMultiOptions input:checked")];
				if (!inputs.length || inputs.length > 8) {
					drawingInteractionMessage(workbenchCopy("请选择1至8个图形", "Choose 1 to 8 drawings"));
					return;
				}
				drawingInteraction.busy = true;
				renderDrawingInteraction();
				const button = document.getElementById("drawingMultiApply");
				if (button) button.disabled = true;
				try {
					const binding = await drawingFreshBinding();
					const result = await workbenchTool("workbench_draw_many", {
						context_ref: binding.context_ref,
						symbol: binding.symbol,
						request_id: `multi-${crypto.randomUUID()}`,
						drawings: inputs.map((input) => ({
							tool: input.dataset.multiTool,
							direction: input.dataset.direction || "both",
							lookback_bars: 240
						}))
					});
					const names = {
						horizontal: t("drawHorizontal"),
						trend: t("drawTrend"),
						fibonacci: t("drawFibonacci"),
						abc: "ABC",
						channel: workbenchCopy("通道", "Channel"),
						double_bottom: workbenchCopy("双底", "Double bottom"),
						double_top: workbenchCopy("双顶", "Double top"),
						head_shoulders_bottom: workbenchCopy("头肩底", "Inverse head and shoulders"),
						platform: workbenchCopy("平台", "Platform"),
						nine_count: workbenchCopy("九转", "Nine Count")
					};
					drawingInteractionMessage(result.items.map((item) => `${names[item.tool] || item.tool}：${item.status === "applied" ? workbenchCopy("已绘制", "Drawn") : item.status === "no_candidate" ? workbenchCopy("无合格候选", "No suitable candidate") : ["queued", "delivered"].includes(item.status) ? workbenchCopy("等待确认", "Awaiting confirmation") : workbenchCopy("未完成", "Not completed")}`).join(" · "));
				} catch (error) {
					drawingInteractionMessage(workbenchCopy("未完成绘图：", "Drawing not completed: ") + error.message);
				} finally {
					drawingInteraction.busy = false;
					if (button) button.disabled = false;
					renderDrawingInteraction();
				}
			}
			function bindDrawingInteraction() {
				window.__DSH_KLINE_SELECTED_DRAWING__ = () => drawingSelectedCommand()?.id || null;
				window.__DSH_KLINE_RECORD_DRAWING__ = (token, event, focusIds) => drawingRecordApplication({
					token,
					event,
					focusIds,
					key: drawingInteractionKey()
				});
				document.getElementById("workbenchMultiBtn")?.addEventListener("click", (event) => {
					const panel = document.getElementById("drawingMultiOptions");
					panel.hidden = !panel.hidden;
					document.getElementById("drawingWorkbench").classList.toggle("multi-mode", !panel.hidden);
					event.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
				});
				document.getElementById("drawingMultiApply")?.addEventListener("click", () => drawingDrawMany());
				document.getElementById("drawingUndo")?.addEventListener("click", () => drawingUndoRedo("undo").catch(() => {}));
				document.getElementById("drawingRedo")?.addEventListener("click", () => drawingUndoRedo("redo").catch(() => {}));
				document.getElementById("drawingSelectedDelete")?.addEventListener("click", () => {
					const cmd = drawingSelectedCommand();
					if (!cmd) return;
					drawingPerform({
						kind: cmd.kind || DRAWING_EDIT_KINDS[cmd.type],
						action: "delete",
						object_id: cmd.id
					}).catch(() => {});
				});
				document.getElementById("drawingSelectedEdit")?.addEventListener("click", () => {
					const cmd = drawingSelectedCommand();
					if (!cmd) return;
					drawingInteraction.editingId = drawingInteraction.editingId === cmd.id ? null : cmd.id;
					renderDrawingInteraction();
					if (drawingInteraction.editingId) window.requestAnimationFrame?.(() => {
						if (drawingSelectedCommand()?.id === cmd.id) focusAutoPreview(drawingAnchors(cmd).map((anchor) => anchor.time));
					});
				});
				document.addEventListener("keydown", (event) => {
					const target = event.composedPath?.()[0] || event.target;
					if (target?.matches?.("input,textarea,select,[contenteditable=true]") || target?.isContentEditable) return;
					if ((event.metaKey || event.ctrlKey) && !event.altKey && ["z", "y"].includes(event.key.toLowerCase())) {
						const direction = event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo";
						if (drawingHistory()[direction].length) {
							event.preventDefault();
							drawingUndoRedo(direction).catch(() => {});
						}
					} else if (event.key === "Escape" && !drawingInteraction.busy) {
						if (drawingInteraction.drag) {
							event.preventDefault();
							drawingInteraction.drag.cancel?.();
							return;
						}
						drawingInteraction.selected = null;
						renderDrawingInteraction();
						window.__DSH_KLINE_REPORT_CONTEXT__?.();
					}
				});
			}
			function isSupportResistanceLevel(cmd) {
				const from = Number(cmd?.from?.price);
				const to = Number(cmd?.to?.price);
				if (!Number.isFinite(from) || !Number.isFinite(to) || Math.abs(from - to) > 1e-8) return false;
				const text = `${cmd?.id || ""} ${cmd?.label || ""}`;
				return /(support|resistance|level|支撑|压力|价位)/i.test(text);
			}
			function levelLineText(cmd, price) {
				const label = String(cmd?.label || "").trim();
				const value = fmt(Number(price), 2);
				return label.includes(value) ? label : `${label || t("level")} ${value}`;
			}
			async function applyChartCommands(payload) {
				if (payload?.drawing_guard || payload?.view_source_guard) throw new Error("尚未通过网页应用协议的候选不能直接渲染");
				if (!kchart) return;
				lastChartPayload = payload;
				clearOverlays();
				clearBackendIndicators();
				crosshairCandle = null;
				activeMaMaps = [];
				activeVwapMap = null;
				activeIndicatorMaps = /* @__PURE__ */ new Map();
				const maLayer = document.getElementById("maLayer");
				const maLegend = document.getElementById("maLegend");
				if (maLayer) maLayer.innerHTML = "";
				if (maLegend) maLegend.innerHTML = "";
				const cmds = payload.chartCommands || [];
				for (const cmd of cmds) if (cmd.type === "SET_CANDLES" && Array.isArray(cmd.rows)) {
					currentCandles = cmd.rows;
					const kd = toKlineData(cmd.rows);
					if (kd.length) kchart.applyNewData(kd);
				}
				const levelSignature = keyLevelDataSignature(currentCandles);
				if (levelSignature !== keyLevelPlanCurrentSignature) {
					keyLevelsRequestVersion++;
					keyLevelPlanCurrentSignature = levelSignature;
					keyLevelPlanAnalyzedSignature = "";
					keyLevelPlanRequestedSignature = "";
					keyLevelPlanLoading = false;
					analysisLevels = analysisLevels.filter((item) => item.symbol !== currentSymbol);
					saveWorkspacePreferences();
					renderLevelsPanel();
				}
				refreshChartTheme();
				const directComparison = cmds.find((cmd) => cmd.type === "SET_COMPARISON_SERIES" && Array.isArray(cmd.series));
				if (directComparison) {
					comparisonSeries = directComparison.series.filter((item) => item && item.symbol && Array.isArray(item.rows) && item.rows.length >= 2).slice(0, MAX_COMPARISONS).map((item, index) => ({
						symbol: String(item.symbol),
						name: String(item.name || item.symbol),
						rows: item.rows,
						exchange_timezone: item.exchange_timezone,
						interval: item.interval || comparisonInterval(),
						requestedLimit: item.rows.length,
						color: COMPARISON_COLORS[index % COMPARISON_COLORS.length],
						visible: item.visible !== false
					}));
					comparisonRestores = [];
					renderComparisons();
				}
				drawAgentRectangleCommands(cmds);
				drawAgentFibonacciCommands(cmds);
				drawAgentPolylineCommands(cmds);
				drawAgentAnnotationCommands(cmds);
				drawHorizontalLineCommands(cmds);
				drawAgentTrendLineCommands(cmds);
				drawAgentChannelCommands(cmds);
				const paneRank = (cmd) => {
					const index = indicatorPaneOrder.indexOf(String(cmd.name || "").toLowerCase());
					return index < 0 ? -1 : index;
				};
				cmds.filter((cmd) => cmd.type === "SET_INDICATOR_SERIES" && shouldRenderIndicatorSeries(cmd, payload)).sort((left, right) => paneRank(left) - paneRank(right)).forEach(applyIndicatorSeries);
				const renderedLevelPrices = /* @__PURE__ */ new Set();
				for (const cmd of cmds) if (cmd.type === "SET_RANGE" && (!payload.local_render || payload.fit_to_data)) try {
					kchart.scrollToTimestamp?.(Number(cmd.end) * 1e3);
					kchart.setOffsetRightDistance?.(72);
				} catch {}
				else if (cmd.type === "DRAW_TREND_LINE") {
					const s = nearestCandle(Number(cmd.from?.time));
					const e = nearestCandle(Number(cmd.to?.time));
					if (s && e) try {
						const fromPrice = Number(cmd.from?.price || s.close);
						const toPrice = Number(cmd.to?.price || e.close);
						if (isSupportResistanceLevel(cmd)) {
							renderedLevelPrices.add(toPrice.toFixed(6));
							kchart.createOverlay({
								name: "ftvTextMarker",
								id: `level:${cmd.id || `${s.time}:${e.time}`}`,
								groupId: "analysis",
								paneId: "candle_pane",
								extendData: {
									text: levelLineText(cmd, toPrice),
									colorName: cmd.color || "info"
								},
								onClick: () => {
									publishSelection(markerSelection(cmd));
									drawSelectionHighlight(e);
									return true;
								},
								points: [{
									timestamp: e.time * 1e3,
									value: toPrice
								}]
							});
							continue;
						}
						kchart.createOverlay({
							name: "ftvTrendLine",
							id: cmd.id || void 0,
							groupId: "analysis",
							paneId: "candle_pane",
							extendData: {
								label: cmd.label || "",
								colorName: cmd.color || "danger"
							},
							onClick: () => {
								publishSelection(markerSelection(cmd));
								drawSelectionHighlight(nearestCandle(Number(cmd.from?.time)));
								return true;
							},
							points: [{
								timestamp: s.time * 1e3,
								value: fromPrice
							}, {
								timestamp: e.time * 1e3,
								value: toPrice
							}]
						});
					} catch {}
				} else if (cmd.type === "TEXT_MARKER") {
					const c = nearestCandle(Number(cmd.time));
					if (c) try {
						if (renderedLevelPrices.has(Number(cmd.price || c.high).toFixed(6))) continue;
						kchart.createOverlay({
							name: "ftvTextMarker",
							id: cmd.id || void 0,
							groupId: "analysis",
							paneId: "candle_pane",
							extendData: {
								text: cmd.text || "标注",
								colorName: cmd.color || "info"
							},
							onClick: () => {
								publishSelection(markerSelection(cmd));
								drawSelectionHighlight(c);
								return true;
							},
							points: [{
								timestamp: c.time * 1e3,
								value: Number(cmd.price || c.high)
							}]
						});
					} catch {}
				}
				drawAgentSeriesLineCommands(cmds);
				drawAgentPriceBandCommands(cmds);
				drawAgentPriceStickCommands(cmds);
				drawAgentPatternGroupCommands(cmds);
				renderAutomaticNineOverlay();
				recalcChartHeight();
				applyPaneLayouts();
				renderChartMeta(currentCandles.at(-1));
				drawPriceAlertOverlays();
				renderPriceAlerts();
				drawComparisonLayer();
				renderUserDrawings();
				drawLevelOverlays();
				if (currentSelection?.kind === "range") drawRangeHighlight();
				else if (currentSelection?.candle) drawSelectionHighlight(nearestCandle(currentSelection.candle.time));
				if (!payload.local_render || payload.fit_to_data) window.requestAnimationFrame(() => {
					fitChartToData();
					finishPendingDrawingFocus(payload);
				});
				else {
					scheduleChartOverlayRender();
					window.requestAnimationFrame(() => finishPendingDrawingFocus(payload));
				}
				if (keyLevelPlanExpanded && keyLevelPlanCurrentSignature && keyLevelPlanAnalyzedSignature !== keyLevelPlanCurrentSignature && keyLevelPlanRequestedSignature !== keyLevelPlanCurrentSignature) analyzeKeyLevels().catch(console.warn);
				if (automaticNine.enabled) automaticNineTick();
			}
			function renderHeader(name, symbol, rows) {
				const identity = resolveSymbolIdentity(symbol, name);
				const normalizedSymbol = identity.symbol;
				const displayName = identity.name || symbol || "dsh_kline";
				const nameEl = document.getElementById("name");
				const symbolEl = document.getElementById("symbolChip");
				nameEl.textContent = displayName;
				symbolEl.textContent = normalizedSymbol || "—";
				symbolEl.hidden = !normalizedSymbol || displayName.toUpperCase() === normalizedSymbol;
				if (!rows || !rows.length) return;
				const last = rows[rows.length - 1], prev = rows[rows.length - 2];
				const close = document.getElementById("qClose");
				close.textContent = fmt(Number(last.close), 2);
				if (prev) {
					const delta = Number(last.close) - Number(prev.close);
					const chg = (Number(last.close) / Number(prev.close) - 1) * 100;
					const el = document.getElementById("qChange");
					close.className = "close " + (chg >= 0 ? "up" : "down");
					el.textContent = (delta >= 0 ? "+" : "") + delta.toFixed(2) + "  " + (chg >= 0 ? "+" : "") + chg.toFixed(2) + "%";
					el.className = "change " + (chg >= 0 ? "up" : "down");
					document.getElementById("qMeta").textContent = `${t("volume")} ${fmtVolumeWan(last.volume)}`;
				}
			}
			function isSymbolLikeName(value, symbol = "") {
				const text = String(value || "").trim();
				const normalized = String(symbol || "").trim().toUpperCase();
				if (!text) return true;
				if (normalized && text.toUpperCase() === normalized) return true;
				return text.toUpperCase() === normalized.split(".", 1)[0];
			}
			function preferredSymbolName(...values) {
				const symbol = values.at(-1) || "";
				return values.slice(0, -1).find((value) => value && !isSymbolLikeName(value, symbol)) || symbol;
			}
			function normalizeSymbolInput(value) {
				const raw = String(value || "").trim().toUpperCase().replace(/\s+/g, "");
				if (!raw) return "";
				const prefixed = raw.match(/^(SH|SZ|BJ)(\d{6})$/);
				if (prefixed) return `${prefixed[2]}.${prefixed[1] === "SH" ? "XSHG" : prefixed[1] === "SZ" ? "XSHE" : "BJSE"}`;
				const suffixed = raw.match(/^(\d{1,6})(?:\.(SH|SZ|BJ|XSHG|XSHE|BJSE|HK|HKG))$/);
				if (suffixed) {
					const suffix = suffixed[2] === "SH" ? "XSHG" : suffixed[2] === "SZ" ? "XSHE" : suffixed[2] === "BJ" ? "BJSE" : suffixed[2] === "HKG" ? "HK" : suffixed[2];
					return `${suffix === "HK" ? suffixed[1].padStart(5, "0") : suffixed[1]}.${suffix}`;
				}
				if (/^\d{6}$/.test(raw)) return `${raw}.${raw.startsWith("6") || raw.startsWith("68") ? "XSHG" : "XSHE"}`;
				if (/^\d{1,5}$/.test(raw)) return `${raw.padStart(5, "0")}.HK`;
				if (/^[A-Z][A-Z0-9_-]{0,15}$/.test(raw)) return `${raw}.US`;
				return raw;
			}
			function directoryEntryForSymbol(symbol) {
				const canonical = normalizeSymbolInput(symbol);
				if (!canonical || !Array.isArray(symbolDirectory)) return null;
				return symbolDirectory.find((item) => normalizeSymbolInput(item?.symbol) === canonical) || null;
			}
			function resolveSymbolIdentity(symbol, name = "") {
				const canonical = normalizeSymbolInput(symbol);
				const displayName = preferredSymbolName(directoryEntryForSymbol(canonical)?.name, name, canonical);
				return {
					symbol: canonical,
					name: displayName === canonical ? "" : displayName
				};
			}
			function renderCards(cards) {
				const el = document.getElementById("cards");
				if (!cards || !cards.length) {
					el.style.display = "none";
					el.innerHTML = "";
					return;
				}
				el.style.display = "flex";
				el.innerHTML = cards.slice(0, 8).map((c) => {
					const v = Number(c.value);
					const cls = Number.isFinite(v) ? v < 0 ? "down" : v > 0 ? "up" : "" : "";
					const txt = Number.isFinite(v) ? (v >= 0 && (c.unit === "%" || String(c.id || "").includes("draw") || String(c.id || "").includes("return")) ? "+" : "") + v.toFixed(2) + (c.unit || "") : String(c.value ?? "");
					return `<div class="card"><div class="k">${escapeHtml(c.title || c.id || "")}</div><div class="v ${cls}">${escapeHtml(txt)}</div></div>`;
				}).join("");
			}
			function hideRangeStatsCard() {
				const card = document.getElementById("rangeStatsCard");
				if (!card) return;
				card.hidden = true;
				card.innerHTML = "";
			}
			function renderRangeStatsCard(data) {
				const card = document.getElementById("rangeStatsCard");
				if (!card) return;
				const percent = (value) => Number.isFinite(Number(value)) ? `${Number(value) >= 0 ? "+" : ""}${Number(value).toFixed(2)}%` : "--";
				const tone = (value) => Number(value) > 0 ? "up" : Number(value) < 0 ? "down" : "";
				const intervalLabel = sourceCandleInterval === "minute" ? t("intraday") : t(currentInterval || "day");
				const start = Number(data.start_time ?? rangePickStart?.time);
				const end = Number(data.end_time ?? rangePickEnd?.time);
				const item = (label, value, cls = "") => `<div class="selection-candle-value"><dt>${escapeHtml(label)}</dt><dd${cls ? ` class="${cls}"` : ""}>${escapeHtml(value)}</dd></div>`;
				const returnTone = tone(data.return_pct);
				card.innerHTML = `<div class="selection-banner-header"><span class="selection-banner-title">${escapeHtml(currentName || currentSymbol || "K 线")}</span><span class="selection-banner-state">${escapeHtml(`${intervalLabel} · ${rt("statistics")}`)}</span></div><div class="selection-banner-actions"><button class="btn selection-dismiss range-stats-dismiss" aria-label="关闭" title="关闭">×</button></div><dl class="selection-candle-values">${[
					item(rt("startTime"), Number.isFinite(start) ? fmtCandleTimestamp(start) : "--"),
					item(rt("endTime"), Number.isFinite(end) ? fmtCandleTimestamp(end) : "--"),
					item(rt("return"), percent(data.return_pct), returnTone),
					item(rt("amplitude"), percent(data.amplitude_pct)),
					item(rt("drawdown"), percent(data.max_drawdown?.max_drawdown_pct), tone(data.max_drawdown?.max_drawdown_pct)),
					item(rt("volume"), fmtVolumeWan(data.total_volume)),
					item(rt("averageVolume"), fmtVolumeWan(data.avg_volume)),
					item(rt("bars"), `${data.bars ?? "--"}${viewLanguage === "zh" ? "根" : ""}`)
				].join("")}</dl>`;
				card.querySelector?.(".range-stats-dismiss")?.addEventListener("click", () => {
					clearRangePick();
					setChartStatus("");
				});
				card.hidden = false;
				positionRangeStatsCard();
			}
			function renderTables(tables) {
				const el = document.getElementById("tables");
				if (!tables || !tables.length) {
					el.style.display = "none";
					el.innerHTML = "";
					return;
				}
				el.style.display = "block";
				el.innerHTML = tables.map((t, i) => {
					const headers = t.headers || [];
					const rows = t.rows || [];
					const th = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
					const trs = rows.map((r) => `<tr>${(r || []).map((c) => `<td>${escapeHtml(String(c ?? ""))}</td>`).join("")}</tr>`).join("");
					return `<div class="t-title">表 ${i + 1}${t.title ? " · " + escapeHtml(t.title) : ""}</div><table class="t"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
				}).join("");
			}
			function showError(msg) {
				const el = document.getElementById("errorBox");
				if (!el || window.__DSH_KLINE_DISPOSED__) return;
				if (!msg) {
					el.style.display = "none";
					el.textContent = "";
					return;
				}
				el.style.display = "block";
				el.textContent = msg;
			}
			function dataFetchFailureDetail(error) {
				const code = String(error?.code || error?.error_code || "").toLowerCase();
				if (code === "free_stock_unavailable") return t("freeStockUnavailable");
				if (code === "request_rejected") return t("ftshareRequestRejected");
				if (error?.ftshare_key_configured === false && code === "capability_limited") return t("ftshareAnonymousLimited");
				if (error?.ftshare_key_configured === false && [
					"rate_limited",
					"auth_required",
					"invalid_key"
				].includes(code)) return t(isIntradayRange() ? "ftshareMinuteKeyRequired" : "noKeyStockData");
				if (code === "rate_limited") return t("ftshareProbeRateLimited");
				if (code === "capability_limited" || code === "insufficient_quota") return t("ftshareProbePlanLimited");
				if (code === "auth_required" || code === "invalid_key") return t("ftshareProbeAuthRequired");
				const raw = String(error?.message || error || "").trim();
				if (!raw) return "--";
				const http = raw.match(/HTTP\s+(\d{3})/i);
				if (http) {
					if (http[1] === "401" && isIntradayRange()) return t("ftshareMinuteKeyRequired");
					if (http[1] === "401" || http[1] === "403") return viewLanguage === "zh" ? "当前数据源暂未提供这部分数据，请配置 FTSHARE_API_KEY 后重试，或切换数据源。" : "This data is not available from the current source. Set FTSHARE_API_KEY and retry, or switch data source.";
					const detail = /系统错误/.test(raw) ? "（上游系统错误）" : "";
					return `FTShare HTTP ${http[1]}${detail}`;
				}
				if (/ftshare_not_installed/i.test(raw)) return "FTShare SDK 未安装";
				if (/(timeout|timed out)/i.test(raw)) return "数据源请求超时";
				if (/(network|connection|resolve)/i.test(raw)) return "无法连接数据源";
				return raw.replace(/^ftshare stock_candlesticks failed:\s*/i, "FTShare：").slice(0, 180);
			}
			function clearDataFetchError() {
				lastDataFetchRequest = null;
				showError("");
			}
			function showFtshareIntradayUnavailable() {
				lastDataFetchRequest = null;
				const el = document.getElementById("errorBox");
				if (!el) return;
				el.style.display = "flex";
				el.innerHTML = `<span class="err-message">${escapeHtml(t("ftshareIntradayUnavailable"))}</span>`;
			}
			function showDataFetchError(error, request) {
				lastDataFetchRequest = request || null;
				const el = document.getElementById("errorBox");
				if (!el) return;
				const detail = dataFetchFailureDetail(error);
				el.style.display = "flex";
				el.innerHTML = `<span class="err-message">${escapeHtml(isIntradayKeyRequired(error) || /HTTP\s+(401|403)/i.test(String(error?.message || error || "")) ? t("friendlyNotice") : t("dataFailed"))}：${escapeHtml(detail)}</span><button class="btn" id="retryDataFetchBtn" type="button">${escapeHtml(t("retry"))}</button>` + (error?.ftshare_key_configured === false && [
					"rate_limited",
					"auth_required",
					"invalid_key"
				].includes(String(error?.code || "").toLowerCase()) ? `<button class="btn" id="configureDataSourceBtn" type="button">${escapeHtml(t("configureDataSource"))}</button>` : "");
			}
			function isIntradayKeyRequired(error) {
				return isIntradayRange() && /HTTP\s+401/i.test(String(error?.message || error || ""));
			}
			async function retryLastDataFetch() {
				const request = lastDataFetchRequest;
				if (!request?.symbol || openingSymbol) return;
				await openSymbol(request.symbol, request.name || request.symbol, { preserveOnFailure: Boolean(currentCandles.length) });
			}
			const INDICATOR_HISTORY_BUFFER_DAYS = 180;
			function rangeLabel(key = currentRangeKey) {
				if (key === "custom") return t("custom");
				return t(RANGE_PRESETS[key]?.labelKey || "range1y");
			}
			function dateInputValue(timestamp) {
				if (!Number.isFinite(Number(timestamp))) return "";
				const date = /* @__PURE__ */ new Date(Number(timestamp) * 1e3);
				const month = String(date.getMonth() + 1).padStart(2, "0");
				const day = String(date.getDate()).padStart(2, "0");
				return `${date.getFullYear()}-${month}-${day}`;
			}
			function dateInputTimestamp(value, endOfDay = false) {
				if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
				const stamp = (/* @__PURE__ */ new Date(`${value}${endOfDay ? "T23:59:59" : "T00:00:00"}`)).getTime();
				return Number.isFinite(stamp) ? Math.floor(stamp / 1e3) : null;
			}
			function rangeDisplayLimit(key = currentRangeKey) {
				if (key === "1d") return 250;
				if (key === "5d") return 260;
				if (key === "ytd") {
					const now = /* @__PURE__ */ new Date();
					return Math.min(4e3, Math.ceil((now - new Date(now.getFullYear(), 0, 1)) / 864e5) + 18);
				}
				if (key === "custom") {
					const start = dateInputTimestamp(customRangeStart);
					const end = dateInputTimestamp(customRangeEnd, true);
					if (Number.isFinite(start) && Number.isFinite(end) && end >= start) return Math.min(4e3, Math.ceil((end - start) / 86400) + 2);
				}
				return RANGE_PRESETS[key]?.limit || 390;
			}
			function rangeFetchLimit(key = currentRangeKey) {
				if (isIntradayRange(key)) return rangeDisplayLimit(key);
				return Math.min(4e3, rangeDisplayLimit(key) + INDICATOR_HISTORY_BUFFER_DAYS);
			}
			function isIntradayRange(key = currentRangeKey) {
				return key === "1d" || key === "5d";
			}
			function isFtshareIntradayUnsupportedSymbol(symbol = currentSymbol) {
				const normalized = String(symbol || "").trim().toUpperCase();
				return [
					".US",
					".NASDAQ",
					".NYSE",
					".HK",
					".HKG"
				].some((suffix) => normalized.endsWith(suffix)) || normalized.startsWith("100.NDX") || normalized.startsWith("100.HSI");
			}
			function isFtshareIntradayUnavailable(symbol = currentSymbol, rangeKey = currentRangeKey) {
				return isIntradayRange(rangeKey) && isFtshareIntradayUnsupportedSymbol(symbol);
			}
			function isIntradayPresentation() {
				return sourceCandleInterval === "minute" && isIntradayRange();
			}
			function intradayIntervalValue(key = currentRangeKey) {
				return key === "1d" ? 1 : 5;
			}
			function intradaySessionCount(key = currentRangeKey) {
				return key === "1d" ? 1 : 5;
			}
			function candleFetchArgs(symbol, { rangeKey = currentRangeKey, fullHistory = false } = {}) {
				const intraday = isIntradayRange(rangeKey);
				const request = {
					symbol: String(symbol || "").trim(),
					interval: intraday ? "minute" : "day",
					interval_value: intraday ? intradayIntervalValue(rangeKey) : 1,
					limit: intraday ? rangeFetchLimit(rangeKey) : fullHistory ? PREFETCH_DAILY_LIMIT : rangeFetchLimit(rangeKey),
					adjust: currentAdjust
				};
				if (intraday) request.session_count = intradaySessionCount(rangeKey);
				return request;
			}
			function candleRequestMatches(candidate, request) {
				return String(candidate?.symbol || "").toUpperCase() === String(request?.symbol || "").toUpperCase() && String(candidate?.interval || "").toLowerCase() === String(request?.interval || "").toLowerCase() && Number(candidate?.interval_value || 1) === Number(request?.interval_value || 1) && Number(candidate?.session_count || 0) === Number(request?.session_count || 0) && String(candidate?.adjust || "none").toLowerCase() === String(request?.adjust || "none").toLowerCase() && Number(candidate?.limit || 0) >= Number(request?.limit || 0);
			}
			function freshPrefetchedCandle(request) {
				const now = Date.now();
				let best = null;
				for (const [key, entry] of prefetchedCandles) {
					if (now - Number(entry?.at || 0) > PREFETCH_CANDLE_TTL_MS) {
						prefetchedCandles.delete(key);
						continue;
					}
					if (candleRequestMatches(entry?.request, request) && (!best || Number(entry.request.limit) < Number(best.request.limit))) best = entry;
				}
				return best?.payload || null;
			}
			function pendingCandlePrefetch(request) {
				let best = null;
				for (const entry of candlePrefetchTasks.values()) if (candleRequestMatches(entry?.request, request) && (!best || Number(entry.request.limit) < Number(best.request.limit))) best = entry;
				return best?.promise || null;
			}
			function freshPrefetchedWorkspace(symbol) {
				const key = String(symbol || "").trim().toUpperCase();
				const entry = prefetchedWorkspaces.get(key);
				if (!entry) return null;
				if (Date.now() - Number(entry.at || 0) > PREFETCH_WORKSPACE_TTL_MS) {
					prefetchedWorkspaces.delete(key);
					return null;
				}
				return entry.workspace || null;
			}
			function indicatorVisibilitySnapshot() {
				return {
					maVisible,
					emaVisible,
					vwapVisible,
					volVisible,
					macdVisible,
					kdjVisible,
					bollVisible,
					rsiVisible,
					atrVisible
				};
			}
			function restoreIndicatorVisibility(snapshot) {
				if (!snapshot) return;
				({maVisible, emaVisible, vwapVisible, volVisible, macdVisible, kdjVisible, bollVisible, rsiVisible, atrVisible} = snapshot);
				emaVisible = Boolean(emaVisible);
				syncToggleButtons();
				recalcChartHeight();
			}
			function applyIntradayPresentationDefaults() {
				if (!indicatorsBeforeIntraday) indicatorsBeforeIntraday = indicatorVisibilitySnapshot();
				maVisible = false;
				emaVisible = false;
				vwapVisible = false;
				volVisible = true;
				macdVisible = false;
				kdjVisible = false;
				bollVisible = false;
				rsiVisible = false;
				atrVisible = false;
				syncToggleButtons();
				recalcChartHeight();
			}
			function restorePreIntradayIndicators() {
				if (!indicatorsBeforeIntraday) return;
				const snapshot = indicatorsBeforeIntraday;
				indicatorsBeforeIntraday = null;
				restoreIndicatorVisibility(snapshot);
			}
			function cropRowsForRange(rows) {
				const source = Array.isArray(rows) ? rows.slice() : [];
				if (!source.length) return source;
				if (sourceCandleInterval === "minute" && isIntradayRange()) return source;
				if ([
					"5d",
					"10d",
					"30d"
				].includes(currentRangeKey) && currentInterval === "day") return source.slice(-Number(currentRangeKey.replace("d", "")));
				const last = Number(source[source.length - 1]?.time);
				if (!Number.isFinite(last)) return source;
				let start = null;
				let end = null;
				if (currentRangeKey === "ytd") {
					const year = (/* @__PURE__ */ new Date(last * 1e3)).getFullYear();
					start = Math.floor(new Date(year, 0, 1).getTime() / 1e3);
				} else if (currentRangeKey === "custom") {
					start = dateInputTimestamp(customRangeStart);
					end = dateInputTimestamp(customRangeEnd, true);
				} else {
					const days = RANGE_PRESETS[currentRangeKey]?.days;
					if (Number.isFinite(days)) start = last - Number(days) * 86400;
				}
				const filtered = source.filter((row) => Number(row.time) >= (start ?? -Infinity) && Number(row.time) <= (end ?? Infinity));
				return filtered.length >= 2 ? filtered : source;
			}
			function aggregateRowsForInterval(rows, interval) {
				const source = Array.isArray(rows) ? rows : [];
				if (interval === "day" || !source.length) return source.slice();
				const buckets = /* @__PURE__ */ new Map();
				for (const row of source) {
					const parts = new Intl.DateTimeFormat("en-CA", {
						timeZone: exchangeTimezone,
						year: "numeric",
						month: "2-digit",
						day: "2-digit",
						weekday: "short"
					}).formatToParts(/* @__PURE__ */ new Date(Number(row.time) * 1e3));
					const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
					const year = Number(values.year), month = Number(values.month), day = Number(values.day);
					if (![
						year,
						month,
						day
					].every(Number.isFinite)) continue;
					const localDate = new Date(Date.UTC(year, month - 1, day));
					const dayOffset = (localDate.getUTCDay() + 6) % 7;
					localDate.setUTCDate(localDate.getUTCDate() - dayOffset);
					const week = `${localDate.getUTCFullYear()}-${String(localDate.getUTCMonth() + 1).padStart(2, "0")}-${String(localDate.getUTCDate()).padStart(2, "0")}`;
					const key = interval === "week" ? week : interval === "month" ? `${year}-${String(month).padStart(2, "0")}` : interval === "quarter" ? `${year}-Q${Math.floor((month - 1) / 3) + 1}` : String(year);
					const existing = buckets.get(key);
					if (!existing) {
						buckets.set(key, {
							...row,
							open: Number(row.open),
							high: Number(row.high),
							low: Number(row.low),
							close: Number(row.close),
							volume: Number(row.volume || 0)
						});
						continue;
					}
					existing.high = Math.max(Number(existing.high), Number(row.high));
					existing.low = Math.min(Number(existing.low), Number(row.low));
					existing.close = Number(row.close);
					existing.time = Number(row.time);
					existing.volume += Number(row.volume || 0);
				}
				return [...buckets.values()].sort((a, b) => Number(a.time) - Number(b.time));
			}
			async function requestTaIndicatorCommands(rows) {
				if (!Array.isArray(rows) || rows.length < 2 || rows.length > 4e3) throw new Error("仅支持当前图2至4000根已加载K线的指标计算");
				const names = activeIndicators();
				const sourceHash = candleSequenceHash(rows);
				const settings = {
					ma_periods: indicatorConfig.maPeriods.slice(),
					ema_period: indicatorConfig.emaPeriod,
					volume_ma: indicatorConfig.volumeMa,
					boll_period: indicatorConfig.bollPeriod,
					boll_std: indicatorConfig.bollStd,
					rsi_period: indicatorConfig.rsiPeriod,
					atr_period: indicatorConfig.atrPeriod
				};
				const key = JSON.stringify([
					sourceHash,
					names,
					settings
				]);
				const cached = taIndicatorCache.get(key);
				if (cached) {
					taIndicatorCache.delete(key);
					taIndicatorCache.set(key, cached);
					return cached;
				}
				const result = await callTool("calculate_chart_indicators", {
					rows,
					expected_hash: sourceHash,
					indicators: names,
					...settings
				});
				const data = result?.structuredContent || result || {};
				if (result?.isError || data.ok !== true) throw new Error(data.message || data.error || "TA-Lib 指标计算失败");
				const commands = data.chartCommands;
				const received = Array.isArray(commands) ? commands.map((command) => command.name) : [];
				if (data.source_hash !== sourceHash || data.loaded_bars !== rows.length || data.calculation_engine?.wrapper_version !== "0.8.2" || received.length !== names.length || names.some((name) => !received.includes(name)) || commands.some((command) => command.type !== "SET_INDICATOR_SERIES")) throw new Error("TA-Lib 指标结果与当前K线或计算版本不匹配");
				taIndicatorCache.set(key, data);
				if (taIndicatorCache.size > 16) taIndicatorCache.delete(taIndicatorCache.keys().next().value);
				return data;
			}
			function sourceRowsForCurrentInterval() {
				const raw = sourceCandles.length ? sourceCandles : currentCandles;
				return sourceCandleInterval === "day" ? aggregateRowsForInterval(raw, currentInterval) : raw.slice();
			}
			function hasAlignedSequenceBasis(rows) {
				if (!Array.isArray(rows) || rows.length < 2 || rows.length > 4e3 || lastChartPayload?.symbol !== currentSymbol) return false;
				const previousCommands = lastChartPayload?.chartCommands;
				if (!Array.isArray(previousCommands)) return false;
				const hash = candleSequenceHash(rows);
				return [
					...lastAgentSeriesLines,
					...lastAgentPriceBands,
					...lastAgentPriceSticks
				].some((cmd) => cmd.interval === currentInterval && cmd.bar_count === rows.length && cmd.row_hash === hash && previousCommands.some((previous) => previous.type === cmd.type && previous.id === cmd.id && previous.interval === cmd.interval && previous.row_hash === cmd.row_hash));
			}
			function rowsForCurrentView() {
				const rows = sourceRowsForCurrentInterval();
				const windowRows = cropRowsForRange(rows);
				return windowRows.length < rows.length && hasAlignedSequenceBasis(rows) ? rows : windowRows;
			}
			function buildLocalChartPayload(rows, overrides = {}, indicatorResult = {}) {
				const chartRows = Array.isArray(rows) ? rows : [];
				const analysisRows = cropRowsForRange(chartRows);
				const previousRows = lastChartPayload?.chartCommands?.find((cmd) => cmd.type === "SET_CANDLES")?.rows;
				if (lastChartPayload?.symbol && lastChartPayload?.interval && Array.isArray(previousRows) && lastChartPayload.chartCommands.some((cmd) => [
					"DRAW_AGENT_SERIES_LINE",
					"DRAW_AGENT_PRICE_BAND",
					"DRAW_AGENT_PRICE_STICKS"
				].includes(cmd.type) && !cmd.row_hash)) {
					legacySequenceRowHashes.set(`${lastChartPayload.symbol}|${lastChartPayload.interval}`, candleSequenceHash(previousRows));
					if (legacySequenceRowHashes.size > 12) legacySequenceRowHashes.delete(legacySequenceRowHashes.keys().next().value);
				}
				const sequenceStillAligned = lastChartPayload?.symbol === (overrides.symbol || currentSymbol) && lastChartPayload?.interval === (overrides.interval || currentInterval) && Array.isArray(previousRows) && previousRows.length === chartRows.length && chartRows.every((row, index) => [
					"time",
					"open",
					"high",
					"low",
					"close",
					"volume"
				].every((key) => row[key] === previousRows[index][key]));
				const sequenceRowHash = (lastAgentSeriesLines.length || lastAgentPriceBands.length || lastAgentPriceSticks.length) && chartRows.length ? candleSequenceHash(chartRows) : null;
				const sequenceForView = (cmd) => lastChartPayload?.symbol === (overrides.symbol || currentSymbol) && (cmd.interval !== (overrides.interval || currentInterval) || cmd.bar_count === chartRows.length && (cmd.row_hash ? cmd.row_hash === sequenceRowHash : sequenceStillAligned || legacySequenceRowHashes.get(`${overrides.symbol || currentSymbol}|${overrides.interval || currentInterval}`) === sequenceRowHash));
				const contextRows = sourceRowsForCurrentInterval();
				const dataMeta = overrides.dataMeta || localChartDataMeta || {
					source: "mcp",
					updated_at: Math.floor(Date.now() / 1e3),
					status: "delayed"
				};
				const sourceStep = typeof sourceCandleIntervalValue === "undefined" ? null : sourceCandleIntervalValue;
				return {
					local_render: true,
					calculation_engine: indicatorResult.calculation_engine,
					_live_chart_session: lastChartPayload?.symbol === (overrides.symbol || currentSymbol) ? lastChartPayload._live_chart_session : void 0,
					_live_application_pending: lastChartPayload?.symbol === (overrides.symbol || currentSymbol) ? lastChartPayload._live_application_pending : void 0,
					symbol: overrides.symbol || currentSymbol,
					name: overrides.name || currentName || currentSymbol,
					interval: overrides.interval || currentInterval,
					interval_value: sourceCandleInterval !== "minute" ? 1 : Number.isInteger(sourceStep) && sourceStep >= 1 && sourceStep <= 240 ? sourceStep : null,
					range_key: currentRangeKey,
					adjust: currentAdjust,
					fit_to_data: Boolean(overrides.fitToData),
					indicator_state_version: indicatorStateVersion,
					indicators: activeIndicators(),
					data_meta: {
						...dataMeta,
						analysis_window: {
							start_time: Number(analysisRows[0]?.time),
							end_time: Number(analysisRows.at(-1)?.time),
							bars: analysisRows.length
						},
						chart_context: {
							start_time: Number(contextRows[0]?.time),
							end_time: Number(contextRows.at(-1)?.time),
							bars: contextRows.length,
							warmup_days: INDICATOR_HISTORY_BUFFER_DAYS
						}
					},
					chartCommands: [
						{
							type: "SET_CANDLES",
							rows: chartRows
						},
						{
							type: "SET_RANGE",
							start: Number(analysisRows[0]?.time),
							end: Number(analysisRows.at(-1)?.time)
						},
						...[...indicatorResult.chartCommands || []].sort((a, b) => activeIndicators().indexOf(a.name) - activeIndicators().indexOf(b.name)),
						...lastLines,
						...lastMarks,
						...lastHorizontalLines,
						...lastAgentTrendLines,
						...lastAgentChannels,
						...lastAgentRectangles,
						...lastAgentFibonacci,
						...lastAgentPolylines,
						...lastAgentAnnotations,
						...lastAgentSeriesLines.filter(sequenceForView),
						...lastAgentPriceBands.filter(sequenceForView),
						...lastAgentPriceSticks.filter(sequenceForView),
						...lastAgentPricePatterns,
						...lastAgentNineCounts
					]
				};
			}
			async function renderCurrentViewLocally(options = {}) {
				const requestId = ++localIndicatorRequestId;
				const rows = rowsForCurrentView();
				if (rows.length < 2) throw new Error("数据不足以绘制所选时间范围");
				const sourceRows = sourceRowsForCurrentInterval();
				const identity = [
					currentSymbol,
					currentInterval,
					currentRangeKey,
					currentAdjust,
					indicatorStateVersion
				].join("|");
				const indicatorResult = await requestTaIndicatorCommands(sourceRows);
				if (requestId !== localIndicatorRequestId || identity !== [
					currentSymbol,
					currentInterval,
					currentRangeKey,
					currentAdjust,
					indicatorStateVersion
				].join("|") || candleSequenceHash(sourceRowsForCurrentInterval()) !== indicatorResult.source_hash) return false;
				const payload = buildLocalChartPayload(rows, options, indicatorResult);
				await handleToolResult({ structuredContent: payload });
				if (requestId === localIndicatorRequestId) await syncRenderedChartView(payload);
				return true;
			}
			async function syncRenderedChartView(payload) {
				if (!window.__FT_KLINE_APP__) return;
				const result = await callTool("sync_chart_view", { payload: {
					...payload,
					local_render: true
				} });
				const synced = result?.structuredContent || result || {};
				if (result?.isError || synced.ok !== true || synced.symbol !== currentSymbol) throw new Error(synced.message || synced.error || "图表会话同步失败");
				await window.__FT_KLINE_APP__.refreshObservation();
			}
			async function renderLocalChartWithFeedback() {
				showChartLoading(t("renderingChart"));
				showActivityNotice(t("renderingChart"));
				try {
					await renderCurrentViewLocally({ fitToData: true });
					finishChartLoading(t("dataReady"));
					finishActivityNotice(t("dataReady"));
					return true;
				} catch (error) {
					showError(`${t("renderingChart")} ${String(error?.message || error)}`);
					finishChartLoading(t("dataFailed"), true);
					finishActivityNotice(t("dataFailed"), true);
					return false;
				}
			}
			function syncTimeControls() {
				document.querySelectorAll("[data-range]").forEach((button) => {
					const active = button.dataset.range === currentRangeKey;
					const unavailable = isFtshareIntradayUnavailable(currentSymbol, button.dataset.range);
					button.classList.toggle("active", active);
					button.classList.toggle("data-unavailable", unavailable);
					button.setAttribute("aria-selected", String(active));
					button.setAttribute("aria-disabled", String(unavailable));
					button.title = unavailable ? t("ftshareIntradayUnavailable") : "";
				});
				document.querySelectorAll("[data-interval]").forEach((button) => {
					const active = button.dataset.interval === currentInterval;
					button.classList.toggle("active", active);
					button.setAttribute("aria-selected", String(active));
					button.disabled = isIntradayRange();
					button.title = isIntradayRange() ? t("intradayUnavailable") : "";
				});
				queueOverflowLayout();
			}
			function hasLocalRowsForRange(key) {
				if (sourceCandleInterval !== "day" || !currentSymbol) return false;
				const request = candleFetchArgs(currentSymbol, { rangeKey: key });
				if (sourceCandles.length >= Number(request.limit || 0)) return true;
				return key === "30d" && currentInterval === "day" && sourceCandles.length >= Number(RANGE_PRESETS[key].limit) && hasAlignedSequenceBasis(sourceRowsForCurrentInterval());
			}
			async function setRange(key) {
				if (!RANGE_PRESETS[key]) return;
				if (key === "custom") {
					document.getElementById("customRangePopover")?.classList.toggle("open");
					if (!customRangeStart && currentCandles.length) {
						document.getElementById("customRangeStart").value = dateInputValue(currentCandles[0]?.time);
						document.getElementById("customRangeEnd").value = dateInputValue(currentCandles[currentCandles.length - 1]?.time);
					}
					return;
				}
				if (isFtshareIntradayUnavailable(currentSymbol, key)) {
					showFtshareIntradayUnavailable();
					syncTimeControls();
					return;
				}
				const switchingIntoIntraday = isIntradayRange(key) && !isIntradayRange(currentRangeKey);
				const switchingOutOfIntraday = !isIntradayRange(key) && isIntradayRange(currentRangeKey);
				if (switchingIntoIntraday) applyIntradayPresentationDefaults();
				if (switchingOutOfIntraday) restorePreIntradayIndicators();
				currentRangeKey = key;
				document.getElementById("customRangePopover")?.classList.remove("open");
				syncTimeControls();
				saveWorkspacePreferences();
				if (!currentSymbol) return;
				if (isIntradayRange() || sourceCandleInterval === "minute") await openSymbol(currentSymbol, currentName);
				else if (hasLocalRowsForRange(key)) await renderLocalChartWithFeedback();
				else await openSymbol(currentSymbol, currentName, { preserveOnFailure: true });
			}
			async function setInterval(interval) {
				if (isIntradayRange()) {
					setChartStatus(t("intradayUnavailable"));
					return;
				}
				if (!(/* @__PURE__ */ new Set([
					"day",
					"week",
					"month",
					"quarter",
					"year"
				])).has(interval)) return;
				if (currentInterval === interval) return;
				currentInterval = interval;
				syncTimeControls();
				saveWorkspacePreferences();
				if (!currentSymbol) return;
				if (sourceCandles.length && (sourceCandleInterval === "day" || sourceCandleInterval === interval)) await renderLocalChartWithFeedback();
				else await openSymbol(currentSymbol, currentName);
			}
			function normalizeWatchlistPayload(parsed) {
				if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) return null;
				const groups = Array.isArray(parsed.groups) ? parsed.groups.filter((group) => group && group.id && group.name).slice(0, WATCHLIST_MAX_GROUPS).map((group) => ({
					id: String(group.id),
					name: String(group.name).slice(0, 24)
				})) : [];
				const items = parsed.items.filter((item) => item && item.symbol && item.groupId).slice(0, WATCHLIST_MAX_ITEMS).map((item) => ({
					symbol: String(item.symbol),
					name: String(item.name || item.symbol),
					groupId: String(item.groupId)
				}));
				const rawUpdatedAt = Math.max(0, Number(parsed.updated_at || parsed.updatedAt) || 0);
				return {
					version: 1,
					revision: Math.max(0, Number(parsed.revision) || 0),
					updated_at: rawUpdatedAt > 0 && rawUpdatedAt < 1e11 ? rawUpdatedAt * 1e3 : rawUpdatedAt,
					groups,
					items,
					activeGroupId: String(parsed.active_group_id || parsed.activeGroupId || "default"),
					sort: [
						"manual",
						"change_desc",
						"change_asc"
					].includes(parsed.sort) ? parsed.sort : "manual"
				};
			}
			function applyWatchlistState(state, { acknowledged = false } = {}) {
				watchlistGroups = (state?.groups || []).slice();
				watchlist = (state?.items || []).slice();
				activeWatchlistGroupId = state?.activeGroupId || "default";
				watchlistSort = state?.sort || "manual";
				watchlistRevision = Math.max(0, Number(state?.revision) || 0);
				watchlistUpdatedAt = Math.max(0, Number(state?.updated_at || state?.updatedAt) || 0);
				if (acknowledged) watchlistDirty = false;
				if (!watchlistGroups.some((group) => group.id === "default")) watchlistGroups.unshift({
					id: "default",
					name: t("defaultGroup")
				});
				if (!watchlistGroups.some((group) => group.id === activeWatchlistGroupId)) activeWatchlistGroupId = "default";
				const groupIds = new Set(watchlistGroups.map((group) => group.id));
				watchlist = watchlist.filter((item) => groupIds.has(item.groupId));
			}
			function loadWatchlist() {
				try {
					const stored = window.localStorage?.getItem(WATCHLIST_STORAGE_KEY);
					const state = normalizeWatchlistPayload(JSON.parse(stored || "null"));
					if (state) {
						applyWatchlistState(state);
						return;
					}
					const legacy = JSON.parse(window.localStorage?.getItem(LEGACY_WATCHLIST_STORAGE_KEY) || "[]");
					applyWatchlistState({
						groups: [],
						items: Array.isArray(legacy) ? legacy.filter((item) => item && item.symbol).slice(0, WATCHLIST_MAX_ITEMS).map((item) => ({
							symbol: String(item.symbol),
							name: String(item.name || item.symbol),
							groupId: "default"
						})) : [],
						activeGroupId: "default",
						sort: "manual"
					});
				} catch {
					applyWatchlistState({
						groups: [],
						items: [],
						activeGroupId: "default",
						sort: "manual"
					});
				}
			}
			function watchlistPayload() {
				return {
					version: 1,
					revision: watchlistRevision,
					updated_at: watchlistUpdatedAt,
					groups: watchlistGroups,
					items: watchlist,
					activeGroupId: activeWatchlistGroupId,
					sort: watchlistSort
				};
			}
			function writeWatchlistFallback() {
				try {
					window.localStorage?.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlistPayload()));
				} catch {}
			}
			function hasWatchlistContent(state = watchlistPayload()) {
				return Boolean((state.items || []).length || (state.groups || []).some((group) => group.id !== "default"));
			}
			function mergeWatchlistStates(primary, secondary) {
				const first = normalizeWatchlistPayload(primary) || normalizeWatchlistPayload({ items: [] });
				const second = normalizeWatchlistPayload(secondary) || normalizeWatchlistPayload({ items: [] });
				const groups = [];
				const seenGroups = /* @__PURE__ */ new Set();
				for (const group of [...first.groups || [], ...second.groups || []]) {
					if (!group?.id || seenGroups.has(group.id) || groups.length >= WATCHLIST_MAX_GROUPS) continue;
					seenGroups.add(group.id);
					groups.push(group);
				}
				const allowed = new Set(groups.map((group) => group.id));
				const items = [];
				const seenItems = /* @__PURE__ */ new Set();
				for (const item of [...first.items || [], ...second.items || []]) {
					const key = `${item?.symbol || ""}\u0000${item?.groupId || ""}`;
					if (!item?.symbol || !allowed.has(item.groupId) || seenItems.has(key) || items.length >= WATCHLIST_MAX_ITEMS) continue;
					seenItems.add(key);
					items.push(item);
				}
				return normalizeWatchlistPayload({
					...first,
					groups,
					items,
					activeGroupId: allowed.has(first.activeGroupId) ? first.activeGroupId : "default"
				});
			}
			function markWatchlistDirty() {
				watchlistDirty = true;
				watchlistUpdatedAt = Date.now();
			}
			function applyAcknowledgedWatchlist(response) {
				const saved = normalizeWatchlistPayload(response?.watchlist);
				if (!saved) return false;
				applyWatchlistState(saved, { acknowledged: true });
				writeWatchlistFallback();
				renderWatchlist();
				return true;
			}
			async function syncWatchlistFromService() {
				try {
					const result = await callMarketTool("watchlist_get", {}, 1);
					const structured = result?.structuredContent || result || {};
					const remote = normalizeWatchlistPayload(structured.watchlist);
					if (!structured.ok || !remote) return false;
					const hasRemoteContent = remote.revision > 0 || hasWatchlistContent(remote);
					const local = watchlistPayload();
					if (!hasRemoteContent) {
						if (hasWatchlistContent(local)) return saveWatchlistToService();
						return true;
					}
					if (watchlistDirty) {
						if (remote.revision !== watchlistRevision) {
							applyWatchlistState({
								...mergeWatchlistStates(remote, local),
								revision: remote.revision,
								updated_at: remote.updated_at
							});
							markWatchlistDirty();
							writeWatchlistFallback();
						}
						return saveWatchlistToService();
					}
					if (remote.revision > watchlistRevision || remote.updated_at >= watchlistUpdatedAt) {
						applyWatchlistState(remote, { acknowledged: true });
						writeWatchlistFallback();
						renderWatchlist();
						return true;
					}
					if (hasWatchlistContent(local)) return saveWatchlistToService();
				} catch (error) {
					console.warn("watchlist sync", error);
				}
				return false;
			}
			async function saveWatchlistToService({ retryOnConflict = true } = {}) {
				if (watchlistSaveInFlight) {
					watchlistSaveQueued = true;
					return watchlistSaveInFlight;
				}
				watchlistSaveInFlight = (async () => {
					try {
						let payload = watchlistPayload();
						for (let attempt = 0; attempt < (retryOnConflict ? 2 : 1); attempt += 1) {
							const result = await callMarketTool("watchlist_save", { watchlist: payload }, 1);
							const structured = result?.structuredContent || result || {};
							if (structured.ok && applyAcknowledgedWatchlist(structured)) return true;
							if (structured.error === "watchlist_conflict" && attempt === 0 && retryOnConflict) {
								const remote = normalizeWatchlistPayload(structured.watchlist);
								if (remote) {
									applyWatchlistState({
										...mergeWatchlistStates(remote, payload),
										revision: remote.revision,
										updated_at: remote.updated_at
									});
									markWatchlistDirty();
									writeWatchlistFallback();
									payload = watchlistPayload();
									continue;
								}
							}
							console.warn("watchlist save", structured.error || "request failed");
							return false;
						}
					} catch (error) {
						console.warn("watchlist save", error);
					}
					return false;
				})();
				try {
					return await watchlistSaveInFlight;
				} finally {
					watchlistSaveInFlight = null;
					if (watchlistSaveQueued) {
						watchlistSaveQueued = false;
						if (watchlistDirty) saveWatchlistToService().catch(console.warn);
					}
				}
			}
			function saveWatchlist() {
				markWatchlistDirty();
				writeWatchlistFallback();
				saveWatchlistToService().catch(console.warn);
			}
			function setLocalDataStatus(message, state = "") {
				const el = document.getElementById("localDataStatus");
				if (!el) return;
				el.className = `settings-provider-status${state ? ` ${state}` : ""}`;
				el.textContent = message || "";
			}
			function exportLocalData() {
				const workspacePreferences = (() => {
					try {
						return JSON.parse(window.localStorage?.getItem(WORKSPACE_STORAGE_KEY) || "null");
					} catch {
						return null;
					}
				})();
				const payload = {
					format: "dsh_kline_local_data",
					version: 1,
					exported_at: (/* @__PURE__ */ new Date()).toISOString(),
					note: "This file does not contain FTShare API keys or other provider credentials.",
					watchlist: {
						groups: watchlistGroups,
						items: watchlist,
						activeGroupId: activeWatchlistGroupId,
						sort: watchlistSort
					},
					priceAlerts,
					userDrawings,
					customLevels,
					analysisLevels,
					comparisons: comparisonSeries.map((item) => ({
						symbol: item.symbol,
						name: item.name,
						visible: item.visible !== false
					})),
					workspacePreferences
				};
				const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
				const url = URL.createObjectURL(blob);
				const link = document.createElement("a");
				link.href = url;
				link.download = `dsh-kline-data-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`;
				document.body.appendChild(link);
				link.click();
				link.remove();
				URL.revokeObjectURL(url);
				setLocalDataStatus(t("localDataExported"), "success");
			}
			function normalizeImportedAlerts(items) {
				return (Array.isArray(items) ? items : []).filter((item) => item && item.symbol && Number.isFinite(Number(item.price))).slice(0, MAX_PRICE_ALERTS).map((item) => ({
					id: String(item.id || `${item.symbol}:${item.price}`),
					symbol: normalizeSymbolInput(item.symbol),
					price: Number(item.price),
					note: String(item.note || "").slice(0, 32)
				})).filter((item) => item.symbol);
			}
			function normalizeImportedDrawings(items) {
				return (Array.isArray(items) ? items : []).filter((item) => item && item.symbol && item.type && Array.isArray(item.points)).slice(0, MAX_USER_DRAWINGS).map((item) => ({
					id: String(item.id || `${item.type}:${item.symbol}`),
					symbol: normalizeSymbolInput(item.symbol),
					type: String(item.type),
					name: String(item.name || "").slice(0, 32),
					points: item.points.slice(0, 2).map((point) => ({
						time: Number(point.time),
						price: Number(point.price)
					})).filter((point) => Number.isFinite(point.time) && Number.isFinite(point.price))
				})).filter((item) => item.symbol && item.points.length >= (item.type === "horizontal" ? 1 : 2));
			}
			async function importLocalData(file) {
				try {
					const payload = JSON.parse(await file.text());
					if (payload?.format !== "dsh_kline_local_data" || Number(payload.version) !== 1) throw new Error("invalid format");
					const watchState = normalizeWatchlistPayload(payload.watchlist);
					if (!watchState) throw new Error("invalid watchlist");
					applyWatchlistState(watchState);
					priceAlerts = normalizeImportedAlerts(payload.priceAlerts);
					userDrawings = normalizeImportedDrawings(payload.userDrawings);
					customLevels = normalizeCustomLevels(payload.customLevels);
					analysisLevels = normalizeAutoLevels(payload.analysisLevels);
					comparisonRestores = (Array.isArray(payload.comparisons) ? payload.comparisons : []).filter((item) => item?.symbol).slice(0, MAX_COMPARISONS).map((item) => ({
						symbol: normalizeSymbolInput(item.symbol),
						name: String(item.name || item.symbol),
						visible: item.visible !== false
					}));
					saveWatchlist();
					saveWorkspacePreferences();
					renderWatchlist();
					renderPriceAlerts();
					drawPriceAlertOverlays();
					renderUserDrawings();
					drawLevelOverlays();
					renderLevelsPanel();
					setLocalDataStatus(t("localDataImported"), "success");
				} catch (error) {
					console.warn("import local data", error);
					setLocalDataStatus(t("localDataInvalid"), "error");
				}
			}
			function activeWatchlistGroup() {
				return watchlistGroups.find((group) => group.id === activeWatchlistGroupId) || watchlistGroups[0] || null;
			}
			function watchedSymbol(symbol, groupId = activeWatchlistGroupId) {
				return watchlist.some((item) => item.symbol === symbol && item.groupId === groupId);
			}
			function refreshWatchCurrentButton() {
				const btn = document.getElementById("watchCurrentBtn");
				if (!btn) return;
				const hasSymbol = Boolean(currentSymbol);
				btn.disabled = !hasSymbol;
				if (!hasSymbol) {
					btn.classList.remove("watched");
					btn.setAttribute("aria-pressed", "false");
					return;
				}
				const watched = watchedSymbol(currentSymbol);
				btn.classList.toggle("watched", watched);
				btn.setAttribute("aria-pressed", String(watched));
				const label = t(watched ? "removeWatch" : "addWatch");
				btn.title = label;
				btn.setAttribute("aria-label", label);
			}
			function setWatchlistRail(open, { persist = true } = {}) {
				const shell = document.getElementById("viewShell");
				const supported = (shell?.clientWidth || window.innerWidth) >= 600;
				watchlistRailOpen = Boolean(open && supported);
				if (watchlistRailOpen) setSettingsOpen(false);
				const rail = document.getElementById("watchlistRail");
				const toggle = document.getElementById("watchlistRailToggle");
				shell?.classList.toggle("watchlist-rail-open", watchlistRailOpen);
				rail?.setAttribute("aria-hidden", String(!watchlistRailOpen));
				toggle?.setAttribute("aria-expanded", String(watchlistRailOpen));
				const label = watchlistRailOpen ? t("closeWatchlistRail") : t("openWatchlistRail");
				if (toggle) {
					toggle.title = label;
					toggle.setAttribute("aria-label", label);
				}
				if (watchlistRailOpen) syncWatchlistFromService();
				if (persist) saveWorkspacePreferences();
				scheduleChartResize();
				reportSize();
			}
			function quoteForWatchItem(item) {
				const quote = watchlistQuotes.get(item.symbol);
				if (!quote || !Number.isFinite(quote.close)) return `<span class="watchlist-quote muted">${escapeHtml(t("noQuote"))}</span>`;
				const direction = quote.changePct >= 0 ? "up" : "down";
				return `<span class="watchlist-quote"><span>${escapeHtml(formatTickerNumber(quote.close))}</span><br /><span class="${direction}">${quote.changePct >= 0 ? "+" : ""}${quote.changePct.toFixed(2)}%</span></span>`;
			}
			function sortedWatchlistItems(items) {
				const rows = items.slice();
				if (watchlistSort === "manual") return rows;
				const direction = watchlistSort === "change_desc" ? -1 : 1;
				return rows.sort((a, b) => direction * ((watchlistQuotes.get(a.symbol)?.changePct ?? -Infinity) - (watchlistQuotes.get(b.symbol)?.changePct ?? -Infinity)));
			}
			function watchlistItemsMarkup(items, rail = false) {
				if (!items.length) return `<div class="watchlist-empty">${escapeHtml(t("watchlistEmpty"))}</div>`;
				return sortedWatchlistItems(items).map((item) => {
					const current = rail && item.symbol === currentSymbol ? " current" : "";
					const checked = selectedWatchSymbols.has(item.symbol) ? " checked" : "";
					const checkbox = rail ? `<input class="watchlist-select" type="checkbox" data-watch-select-symbol="${escapeHtml(item.symbol)}"${checked} aria-label="${escapeHtml(item.name || item.symbol)}" />` : "";
					const draggable = rail && watchlistSort === "manual" ? ` draggable="true" data-watch-drag-symbol="${escapeHtml(item.symbol)}"` : "";
					const handle = rail && watchlistSort === "manual" ? `<span class="watchlist-drag-handle" aria-hidden="true">⠿</span>` : "";
					return `<div class="watchlist-item${current}"${draggable} data-watch-open-symbol="${escapeHtml(item.symbol)}" data-watch-open-name="${escapeHtml(item.name || item.symbol)}"><span class="watchlist-item-main">${handle}${checkbox}<span class="watchlist-item-name">${escapeHtml(item.name || item.symbol)}</span><br /><span class="watchlist-item-symbol">${escapeHtml(item.symbol)}</span></span><span>${quoteForWatchItem(item)}<button class="watchlist-remove" type="button" data-watch-remove-symbol="${escapeHtml(item.symbol)}" title="${escapeHtml(t("removeWatch"))}" aria-label="${escapeHtml(t("removeWatch"))}">&times;</button></span></div>`;
				}).join("");
			}
			function renderWatchlistSummary(items) {
				const el = document.getElementById("watchlistSummary");
				if (!el) return;
				const quotes = items.map((item) => watchlistQuotes.get(item.symbol)).filter(Boolean);
				const up = quotes.filter((item) => item.changePct >= 0).length;
				const down = quotes.filter((item) => item.changePct < 0).length;
				const average = quotes.length ? quotes.reduce((sum, item) => sum + item.changePct, 0) / quotes.length : null;
				el.innerHTML = `<span>${escapeHtml(t("groupSummary"))} ${quotes.length}/${items.length}</span><span><b class="up">${up}</b> / <b class="down">${down}</b>${average == null ? "" : ` · ${average >= 0 ? "+" : ""}${average.toFixed(2)}%`}</span>`;
			}
			function renderWatchlist() {
				const group = activeWatchlistGroup();
				const groupItems = group ? watchlist.filter((item) => item.groupId === group.id) : [];
				const options = watchlistGroups.map((entry) => `<option value="${escapeHtml(entry.id)}" ${entry.id === activeWatchlistGroupId ? "selected" : ""}>${escapeHtml(entry.name)}</option>`).join("");
				const canDelete = Boolean(group && group.id !== "default");
				const select = document.getElementById("watchlistRailGroupSelect");
				const deleteButton = document.getElementById("watchlistRailGroupDeleteBtn");
				const addButton = document.getElementById("watchlistRailGroupAddBtn");
				const renameButton = document.getElementById("watchlistRailGroupRenameBtn");
				if (select) {
					select.innerHTML = options;
					select.setAttribute("aria-label", t("watchlist"));
				}
				if (deleteButton) {
					deleteButton.disabled = !canDelete;
					deleteButton.hidden = !canDelete;
					deleteButton.title = t("deleteGroup");
					deleteButton.setAttribute("aria-label", t("deleteGroup"));
				}
				if (addButton) {
					addButton.title = t("newGroup");
					addButton.setAttribute("aria-label", t("newGroup"));
				}
				if (renameButton) {
					renameButton.disabled = !group;
					renameButton.title = t("renameGroup");
					renameButton.setAttribute("aria-label", t("renameGroup"));
				}
				const railItems = document.getElementById("watchlistRailItems");
				if (railItems) railItems.innerHTML = watchlistItemsMarkup(groupItems, true);
				renderWatchlistSummary(groupItems);
				refreshWatchlistBatchMoveOptions();
				refreshWatchlistBatchBar();
				refreshWatchCurrentButton();
			}
			function toggleWatchlist(symbol = currentSymbol, name = currentName) {
				if (!symbol) return;
				const group = activeWatchlistGroup();
				if (!group) return;
				const index = watchlist.findIndex((item) => item.symbol === symbol && item.groupId === group.id);
				const removing = index >= 0;
				if (removing) watchlist.splice(index, 1);
				else watchlist.unshift({
					symbol,
					name: name || symbol,
					groupId: group.id
				});
				watchlist = watchlist.slice(0, WATCHLIST_MAX_ITEMS);
				saveWatchlist();
				renderWatchlist();
				refreshWatchlistQuotes().catch(() => {});
				setChartStatus(t(removing ? "removeWatch" : "addWatch"));
				window.setTimeout(() => setChartStatus(""), 1200);
			}
			function moveWatchlistItem(symbol, fromGroupId, targetGroupId, beforeSymbol = null) {
				const index = watchlist.findIndex((item) => item.symbol === symbol && item.groupId === fromGroupId);
				if (index < 0) return false;
				const [entry] = watchlist.splice(index, 1);
				const moved = {
					...entry,
					groupId: targetGroupId
				};
				if (beforeSymbol) {
					const at = watchlist.findIndex((item) => item.symbol === beforeSymbol && item.groupId === targetGroupId);
					if (at >= 0) {
						watchlist.splice(at, 0, moved);
						saveWatchlist();
						renderWatchlist();
						return true;
					}
				}
				let insertAt = watchlist.length;
				for (let i = watchlist.length - 1; i >= 0; i -= 1) if (watchlist[i].groupId === targetGroupId) {
					insertAt = i + 1;
					break;
				}
				watchlist.splice(insertAt, 0, moved);
				saveWatchlist();
				renderWatchlist();
				return true;
			}
			function removeSelectedWatchlistSymbols() {
				const group = activeWatchlistGroup();
				if (!group) return 0;
				const doomed = new Set(watchlist.filter((item) => item.groupId === group.id && selectedWatchSymbols.has(item.symbol)).map((item) => item.symbol));
				if (!doomed.size) return 0;
				watchlist = watchlist.filter((item) => !(item.groupId === group.id && doomed.has(item.symbol)));
				doomed.forEach((symbol) => selectedWatchSymbols.delete(symbol));
				saveWatchlist();
				renderWatchlist();
				return doomed.size;
			}
			function selectAllWatchlistSymbols() {
				const group = activeWatchlistGroup();
				if (!group) return;
				const items = watchlist.filter((item) => item.groupId === group.id);
				const allSelected = items.length > 0 && items.every((item) => selectedWatchSymbols.has(item.symbol));
				items.forEach((item) => {
					if (allSelected) selectedWatchSymbols.delete(item.symbol);
					else selectedWatchSymbols.add(item.symbol);
				});
				renderWatchlist();
			}
			function refreshWatchlistBatchBar() {
				const bar = document.getElementById("watchlistBatchBar");
				if (!bar) return;
				const group = activeWatchlistGroup();
				const count = (group ? watchlist.filter((item) => item.groupId === group.id) : []).filter((item) => selectedWatchSymbols.has(item.symbol)).length;
				bar.hidden = count === 0;
				const label = document.getElementById("watchlistBatchCount");
				if (label) label.textContent = `${count}`;
			}
			function refreshWatchlistBatchMoveOptions() {
				const select = document.getElementById("watchlistBatchMoveSelect");
				if (!select) return;
				const current = activeWatchlistGroupId;
				select.innerHTML = `<option value="">移动到…</option>` + watchlistGroups.filter((group) => group.id !== current).map((group) => `<option value="${escapeHtml(group.id)}">${escapeHtml(group.name)}</option>`).join("");
			}
			function moveSelectedWatchlistSymbols(targetGroupId) {
				const group = activeWatchlistGroup();
				if (!group || !targetGroupId || targetGroupId === group.id) return 0;
				if (!watchlistGroups.some((entry) => entry.id === targetGroupId)) return 0;
				const moving = watchlist.filter((item) => item.groupId === group.id && selectedWatchSymbols.has(item.symbol));
				if (!moving.length) return 0;
				const movingSymbols = new Set(moving.map((item) => item.symbol));
				watchlist = watchlist.filter((item) => !(item.groupId === group.id && movingSymbols.has(item.symbol)));
				let insertAt = watchlist.length;
				for (let i = watchlist.length - 1; i >= 0; i -= 1) if (watchlist[i].groupId === targetGroupId) {
					insertAt = i + 1;
					break;
				}
				watchlist.splice(insertAt, 0, ...moving.map((item) => ({
					...item,
					groupId: targetGroupId
				})));
				selectedWatchSymbols.clear();
				watchlist = watchlist.slice(0, WATCHLIST_MAX_ITEMS);
				saveWatchlist();
				renderWatchlist();
				return moving.length;
			}
			let watchlistGroupDialogMode = "create";
			function openWatchlistGroupDialog(mode) {
				const dialog = document.getElementById("groupDialog");
				const input = document.getElementById("groupDialogInput");
				const error = document.getElementById("groupDialogError");
				if (!dialog || !input || !error) return;
				watchlistGroupDialogMode = mode;
				error.textContent = "";
				const title = document.getElementById("groupDialogTitle");
				const submit = document.getElementById("groupDialogSubmit");
				if (mode === "rename") {
					const group = activeWatchlistGroup();
					if (!group) return;
					if (title) title.textContent = t("renameGroup");
					if (submit) submit.textContent = t("save");
					input.value = group.name;
				} else {
					if (title) title.textContent = t("newGroup");
					if (submit) submit.textContent = t("create");
					input.value = "";
				}
				dialog.hidden = false;
				window.requestAnimationFrame(() => {
					input.focus();
					input.select();
				});
			}
			function splitImportEntries(raw) {
				return String(raw || "").split(/[\n\r,，、;；\t]+/).map((line) => line.trim()).filter(Boolean);
			}
			function parseImportEntry(entry) {
				const text = entry.trim();
				if (!text) return null;
				const tokens = text.replace(/^(\d{6}(?:\.[A-Za-z]{2,5})?)\s*[,，、|]+\s*/, "$1 ").split(/[\s|]+/).filter(Boolean);
				let code = "";
				let name = "";
				for (const token of tokens) if (!code && /^\d{6}(\.[A-Za-z]{2,5})?$/.test(token)) code = token;
				else name = name ? `${name} ${token}` : token;
				if (!code) return {
					code: "",
					name: text
				};
				return {
					code: code.split(".")[0],
					name
				};
			}
			function inferExchangeSuffix(code, name = "") {
				const bare = String(code || "").split(".")[0];
				if (!/^\d{6}$/.test(bare)) return "";
				const first = bare[0];
				if (first === "6" || first === "9" || first === "5") return "XSHG";
				if (first === "0" || first === "3" || first === "1" || first === "2") return "XSHE";
				if (first === "4" || first === "8") return "BJSE";
				return "";
			}
			function resolveImportEntry(entry) {
				const parsed = parseImportEntry(entry);
				if (!parsed) return {
					ok: false,
					reason: "无法解析",
					raw: entry
				};
				if (parsed.code) {
					const suffix = /^\d{6}\./.test(parsed.code) ? parsed.code.split(".")[1].toUpperCase() : inferExchangeSuffix(parsed.code);
					const candidate = suffix ? `${parsed.code.split(".")[0]}.${suffix}` : "";
					const directoryHit = candidate ? findSymbolDirectoryEntry(candidate) : null;
					if (directoryHit) return {
						ok: true,
						symbol: directoryHit.symbol,
						name: parsed.name || directoryHit.name
					};
					const bare = parsed.code.split(".")[0];
					const bareHit = symbolDirectory.find((item) => String(item?.symbol || "").split(".")[0] === bare);
					if (bareHit) return {
						ok: true,
						symbol: bareHit.symbol,
						name: parsed.name || bareHit.name
					};
					if (candidate && parsed.name) return {
						ok: true,
						symbol: candidate,
						name: parsed.name
					};
					if (candidate) return {
						ok: false,
						reason: "本地目录中无此代码",
						raw: entry
					};
					return {
						ok: false,
						reason: "代码格式无法识别",
						raw: entry
					};
				}
				if (parsed.name) {
					const needle = parsed.name.trim().toLowerCase();
					const hit = symbolDirectory.find((item) => String(item?.name || "").trim().toLowerCase() === needle) || symbolDirectory.find((item) => String(item?.name || "").toLowerCase().includes(needle));
					if (hit) return {
						ok: true,
						symbol: hit.symbol,
						name: hit.name
					};
					return {
						ok: false,
						reason: "未在本地目录找到该名称",
						raw: entry
					};
				}
				return {
					ok: false,
					reason: "无法解析",
					raw: entry
				};
			}
			function planWatchlistImport(rawText) {
				const entries = splitImportEntries(rawText);
				const group = activeWatchlistGroup();
				const existing = new Set(group ? watchlist.filter((item) => item.groupId === group.id).map((item) => item.symbol) : []);
				const accepted = [];
				const rejected = [];
				const duplicates = [];
				const seen = /* @__PURE__ */ new Set();
				for (const entry of entries) {
					const resolved = resolveImportEntry(entry);
					if (!resolved.ok) {
						rejected.push({
							raw: entry,
							reason: resolved.reason
						});
						continue;
					}
					if (existing.has(resolved.symbol) || seen.has(resolved.symbol)) {
						duplicates.push({
							raw: entry,
							symbol: resolved.symbol
						});
						continue;
					}
					seen.add(resolved.symbol);
					accepted.push({
						symbol: resolved.symbol,
						name: resolved.name || resolved.symbol
					});
				}
				return {
					accepted,
					rejected,
					duplicates,
					total: entries.length,
					remaining: WATCHLIST_MAX_ITEMS - watchlist.length
				};
			}
			function renderWatchlistImportPreview(plan) {
				const box = document.getElementById("importDialogPreview");
				const error = document.getElementById("importDialogError");
				if (error) error.textContent = "";
				if (!box) return;
				if (!plan.total) {
					box.hidden = true;
					box.innerHTML = "";
					return;
				}
				box.hidden = false;
				const rows = [];
				rows.push(`<div class="ok">可导入 ${plan.accepted.length} 只${plan.total ? `（共 ${plan.total} 条输入）` : ""}</div>`);
				if (plan.duplicates.length) rows.push(`<div class="warn">已在分组内，跳过 ${plan.duplicates.length} 只</div>`);
				if (plan.rejected.length) {
					rows.push(`<div class="bad">无法解析 ${plan.rejected.length} 条：</div>`);
					plan.rejected.slice(0, 8).forEach((item) => {
						rows.push(`<div class="bad">· ${escapeHtml(item.raw)} — ${escapeHtml(item.reason)}</div>`);
					});
					if (plan.rejected.length > 8) rows.push(`<div class="bad">· 其余 ${plan.rejected.length - 8} 条省略</div>`);
				}
				if (plan.accepted.length > plan.remaining && plan.remaining >= 0) rows.push(`<div class="warn">超出上限，只有前 ${plan.remaining} 只会被导入</div>`);
				box.innerHTML = rows.join("");
			}
			function openWatchlistImportDialog() {
				const dialog = document.getElementById("importDialog");
				const input = document.getElementById("importDialogInput");
				const preview = document.getElementById("importDialogPreview");
				const error = document.getElementById("importDialogError");
				if (!dialog || !input) return;
				input.value = "";
				if (preview) {
					preview.innerHTML = "";
					preview.hidden = true;
				}
				if (error) error.textContent = "";
				dialog.hidden = false;
				window.requestAnimationFrame(() => input.focus());
			}
			function closeWatchlistImportDialog() {
				const dialog = document.getElementById("importDialog");
				if (dialog) dialog.hidden = true;
			}
			function submitWatchlistImport() {
				const input = document.getElementById("importDialogInput");
				const error = document.getElementById("importDialogError");
				const plan = planWatchlistImport(input?.value);
				if (!plan.accepted.length) {
					if (error) error.textContent = plan.rejected.length ? "没有可导入的标的" : t("groupNameRequired");
					renderWatchlistImportPreview(plan);
					return false;
				}
				const group = activeWatchlistGroup();
				if (!group) return false;
				const room = Math.max(0, WATCHLIST_MAX_ITEMS - watchlist.length);
				const take = plan.accepted.slice(0, room);
				if (!take.length) {
					if (error) error.textContent = "自选已达上限";
					return false;
				}
				watchlist = [...take.map((item) => ({
					...item,
					groupId: group.id
				})), ...watchlist];
				saveWatchlist();
				renderWatchlist();
				refreshWatchlistQuotes().catch(() => {});
				closeWatchlistImportDialog();
				setChartStatus(t("importDone").replace("{count}", String(take.length)));
				window.setTimeout(() => setChartStatus(""), 1600);
				return true;
			}
			function addWatchlistGroup() {
				if (watchlistGroups.length >= WATCHLIST_MAX_GROUPS) return;
				openWatchlistGroupDialog("create");
			}
			function submitWatchlistGroupDialog() {
				const value = document.getElementById("groupDialogInput")?.value;
				return watchlistGroupDialogMode === "rename" ? renameActiveWatchlistGroup(value) : createWatchlistGroup(value);
			}
			function closeWatchlistGroupDialog() {
				const dialog = document.getElementById("groupDialog");
				if (dialog) dialog.hidden = true;
			}
			function createWatchlistGroup(requested) {
				const name = String(requested || "").trim().slice(0, 24);
				const error = document.getElementById("groupDialogError");
				if (!name) {
					if (error) error.textContent = t("groupNameRequired");
					return false;
				}
				if (watchlistGroups.some((group) => group.name === name)) {
					if (error) error.textContent = t("groupNameExists");
					return false;
				}
				const id = `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
				watchlistGroups.push({
					id,
					name
				});
				activeWatchlistGroupId = id;
				saveWatchlist();
				renderWatchlist();
				closeWatchlistGroupDialog();
				return true;
			}
			function renameActiveWatchlistGroup(requested) {
				if (typeof requested === "undefined") {
					openWatchlistGroupDialog("rename");
					return true;
				}
				const group = activeWatchlistGroup();
				const error = document.getElementById("groupDialogError");
				if (!group) return false;
				const name = String(requested || "").trim().slice(0, 24);
				if (!name) {
					if (error) error.textContent = t("groupNameRequired");
					return false;
				}
				if (name === group.name) {
					closeWatchlistGroupDialog();
					return true;
				}
				if (watchlistGroups.some((entry) => entry.id !== group.id && entry.name === name)) {
					if (error) error.textContent = t("groupNameExists");
					return false;
				}
				watchlistGroups = watchlistGroups.map((entry) => entry.id === group.id ? {
					...entry,
					name
				} : entry);
				saveWatchlist();
				renderWatchlist();
				closeWatchlistGroupDialog();
				return true;
			}
			function deleteActiveWatchlistGroup() {
				const group = activeWatchlistGroup();
				if (!group || group.id === "default" || !window.confirm(t("deleteGroupConfirm"))) return;
				watchlistGroups = watchlistGroups.filter((entry) => entry.id !== group.id);
				watchlist = watchlist.filter((item) => item.groupId !== group.id);
				activeWatchlistGroupId = "default";
				saveWatchlist();
				renderWatchlist();
			}
			function setActiveWatchlistGroup(groupId) {
				if (!watchlistGroups.some((group) => group.id === groupId)) return;
				activeWatchlistGroupId = groupId;
				saveWatchlist();
				selectedWatchSymbols.clear();
				renderWatchlist();
				refreshWatchlistQuotes().catch(() => {});
			}
			function handleWatchlistItemsClick(event) {
				event.stopPropagation();
				const target = event.target instanceof Element ? event.target : null;
				const checkbox = target?.closest("[data-watch-select-symbol]");
				if (checkbox) {
					const symbol = checkbox.getAttribute("data-watch-select-symbol");
					if (checkbox.checked) selectedWatchSymbols.add(symbol);
					else selectedWatchSymbols.delete(symbol);
					renderWatchlist();
					return;
				}
				const remove = target?.closest("[data-watch-remove-symbol]");
				if (remove) {
					toggleWatchlist(remove.getAttribute("data-watch-remove-symbol"));
					return;
				}
				const item = target?.closest("[data-watch-open-symbol]");
				if (!item) return;
				openTickerSymbolChart(item.getAttribute("data-watch-open-symbol"), item.getAttribute("data-watch-open-name")).catch(console.warn);
			}
			function setWatchlistQuote(symbol, rows) {
				const source = Array.isArray(rows) ? rows : [];
				const last = source[source.length - 1], prev = source[source.length - 2];
				const close = Number(last?.close), previous = Number(prev?.close);
				if (!Number.isFinite(close)) return;
				watchlistQuotes.set(symbol, {
					close,
					changePct: Number.isFinite(previous) && previous !== 0 ? (close / previous - 1) * 100 : 0,
					updatedAt: Date.now()
				});
			}
			async function refreshWatchlistQuotes() {
				if (watchlistQuoteRefreshInFlight) return;
				const group = activeWatchlistGroup();
				const items = group ? watchlist.filter((item) => item.groupId === group.id).slice(0, WATCHLIST_QUOTE_LIMIT) : [];
				if (!items.length) {
					renderWatchlist();
					return;
				}
				watchlistQuoteRefreshInFlight = true;
				try {
					const queue = items.slice();
					const worker = async () => {
						while (queue.length) {
							const item = queue.shift();
							if (!item) return;
							try {
								const result = await callTool("fetch_candles", {
									symbol: item.symbol,
									interval: "day",
									limit: 3,
									adjust: "none"
								});
								const data = result?.structuredContent || result || {};
								if (data.ok && Array.isArray(data.rows)) setWatchlistQuote(item.symbol, data.rows);
							} catch {}
						}
					};
					await Promise.all(Array.from({ length: Math.min(WATCHLIST_QUOTE_CONCURRENCY, queue.length) }, () => worker()));
				} finally {
					watchlistQuoteRefreshInFlight = false;
					renderWatchlist();
				}
			}
			function startWatchlistQuoteRefresh() {
				refreshWatchlistQuotes().catch(() => {});
				if (watchlistQuoteRefreshTimer) return;
				watchlistQuoteRefreshTimer = window.setInterval(() => refreshWatchlistQuotes().catch(() => {}), WATCHLIST_QUOTE_REFRESH_MS);
			}
			async function openSelectedWatchlistSymbols() {
				const group = activeWatchlistGroup();
				const entries = group ? watchlist.filter((item) => item.groupId === group.id && selectedWatchSymbols.has(item.symbol)).slice(0, 8) : [];
				if (!entries.length) return;
				setSecurityTab("chart");
				for (const entry of entries) await openSymbol(entry.symbol, entry.name);
				selectedWatchSymbols.clear();
				renderWatchlist();
			}
			function formatTickerNumber(value) {
				const number = Number(value);
				return Number.isFinite(number) ? number.toLocaleString(void 0, { maximumFractionDigits: 2 }) : "--";
			}
			function formatTickerUpdatedAt(timestamp) {
				const value = Number(timestamp);
				if (!Number.isFinite(value) || value <= 0) return "--";
				return (/* @__PURE__ */ new Date((value < 1e10 ? value : value / 1e3) * 1e3)).toLocaleTimeString(viewLanguage === "en" ? "en-US" : "zh-CN", {
					timeZone: "Asia/Shanghai",
					hour: "2-digit",
					minute: "2-digit",
					hour12: false
				});
			}
			function tickerStatusLabel(status, stale) {
				if (stale) return t("stale");
				return status === "delayed" ? t("delayed") : status === "closed" ? t("closed") : "";
			}
			const FTSHARE_SDK_URL = ftshareReferralUrl("https://github.com/FTShare-Lab/FTShare-python-sdk", "data-source-sdk");
			const FTSHARE_MCP_URL = ftshareReferralUrl("https://github.com/FTShare-Lab/FTShare-MCP", "data-source-mcp");
			const FTSHARE_DOCS_URL = ftshareReferralUrl("https://market.ft.tech/gateway/doc/p/pb8eizu3", "api-docs");
			const FTSHARE_WEBSITE_URL = "https://ftai.chat/ftshare";
			function ftshareReferralUrl(value, entry = "settings") {
				try {
					const url = new URL(value);
					if (!(url.protocol === "https:" && !url.username && !url.password && !url.port && (url.hostname === "ftai.chat" && [
						"/ftshare",
						"/login",
						"/me/profile"
					].includes(url.pathname.replace(/\/$/, "")) || url.hostname === "market.ft.tech" && url.pathname.startsWith("/gateway/doc/") || url.hostname === "github.com" && /^\/FTShare-Lab\/FTShare-(python-sdk|MCP)(\/|$)/i.test(url.pathname)))) return value;
					const content = /^[a-z0-9][a-z0-9_-]{0,47}$/.test(entry) ? entry : "settings";
					url.searchParams.set("utm_source", "dsh_kline");
					url.searchParams.set("utm_medium", "AI");
					url.searchParams.set("utm_campaign", window.__FT_KLINE_APP__ ? "codex" : "dsh");
					url.searchParams.set("utm_content", content);
					return url.toString();
				} catch {
					return value;
				}
			}
			function ftshareWebsiteUrl(entry = "settings") {
				const content = [
					"header",
					"settings",
					"help",
					"welcome",
					"market_footer"
				].includes(entry) ? entry : "settings";
				return ftshareReferralUrl(FTSHARE_WEBSITE_URL, content);
			}
			function ftshareAccountUrl(entry = "settings") {
				const url = new URL(ftshareWebsiteUrl(entry));
				url.pathname = "/me/profile";
				const login = new URL(ftshareWebsiteUrl(entry));
				login.pathname = "/login";
				login.searchParams.set("redirect_uri", encodeURIComponent(url.toString()));
				return login.toString();
			}
			function syncFtshareReferralLink() {
				document.querySelectorAll("[data-ftshare-entry]").forEach((link) => {
					const entry = link.dataset.ftshareEntry || "settings";
					link.href = link.dataset.ftshareDestination === "account" ? ftshareAccountUrl(entry) : link.dataset.ftshareDestination === "docs" ? ftshareReferralUrl(FTSHARE_DOCS_URL, entry) : ftshareWebsiteUrl(entry);
				});
			}
			const DSH_KLINE_VERSION = "0.6.16";
			const WELCOME_STORAGE_KEY = "dsh_kline_welcome_seen_v1";
			function setSettingsOpen(open) {
				const popover = document.getElementById("settingsPopover");
				const button = document.getElementById("settingsBtn");
				if (!popover || !button) return;
				const nextOpen = Boolean(open);
				if (nextOpen) setWatchlistRail(false);
				popover.classList.toggle("open", nextOpen);
				popover.setAttribute("aria-hidden", String(!nextOpen));
				button.setAttribute("aria-expanded", String(nextOpen));
				if (nextOpen) showSettingsSection();
			}
			function closeWelcome() {
				const dialog = document.getElementById("welcomeDialog");
				if (dialog) dialog.hidden = true;
				try {
					window.localStorage?.setItem(WELCOME_STORAGE_KEY, "1");
				} catch {}
				acknowledgeInterface();
				document.getElementById("interfaceBtn")?.focus();
			}
			function showWelcomeIfFirstRun() {
				const bridge = window.__DSH_KLINE_INTERFACE__;
				if (bridge) {
					const kind = bridge.onboardingKind();
					if (kind === "none") return;
					if (kind === "upgrade") {
						document.getElementById("uiUpgradeCurrent").textContent = interfaceCurrentText();
						document.getElementById("uiUpgradeDialog").hidden = false;
						document.getElementById("uiUpgradeKeep").focus();
						return;
					}
					const hint = document.getElementById("interfaceWelcomeCurrent");
					hint.hidden = false;
					hint.textContent = interfaceCurrentText() + ". " + t("interfaceWelcomeHint");
				}
				let seen = false;
				try {
					seen = window.localStorage?.getItem(WELCOME_STORAGE_KEY) === "1";
				} catch {}
				if (seen) return;
				const dialog = document.getElementById("welcomeDialog");
				if (!dialog) return;
				dialog.hidden = false;
				document.getElementById("welcomeLaterBtn")?.focus();
			}
			function openSettingsFromWelcome() {
				closeWelcome();
				const popover = document.getElementById("settingsPopover");
				const button = document.getElementById("settingsBtn");
				if (!popover || !button) return;
				setSettingsOpen(true);
				showSettingsSection("ftshare");
			}
			function interfaceCurrentText() {
				const state = window.__DSH_KLINE_INTERFACE__ || {
					preference: "auto",
					mode: "classic"
				};
				const label = (value) => value === "auto" ? t("interfaceAuto") : value === "classic" ? t("interfaceClassic") : t("interfaceTab");
				return t("interfaceCurrent").replace("{preference}", label(state.preference)).replace("{mode}", label(state.mode));
			}
			function acknowledgeInterface() {
				window.__DSH_KLINE_INTERFACE__?.acknowledgeOnboarding();
			}
			function closeInterfaceUpgrade() {
				document.getElementById("uiUpgradeDialog").hidden = true;
				acknowledgeInterface();
				document.getElementById("interfaceBtn")?.focus();
			}
			function setInterfaceOpen(open) {
				const panel = document.getElementById("interfacePopover");
				panel.hidden = !open;
				document.getElementById("interfaceBtn").setAttribute("aria-expanded", String(open));
				if (!open) {
					document.getElementById("interfaceBtn").focus();
					return;
				}
				positionInterfacePopover();
				setSettingsOpen(false);
				setWatchlistRail(false);
				const state = window.__DSH_KLINE_INTERFACE__;
				document.getElementById("interfaceStatus").textContent = interfaceCurrentText();
				document.getElementById("interfaceFallback").hidden = !!state?.available;
				let preference = state?.preference || "auto";
				try {
					preference = window.localStorage.getItem("dsh-kline:display-mode:v1") || preference;
					document.getElementById("interfaceAutoOpen").checked = window.localStorage.getItem("dsh-kline:auto-open-after-analysis:v1") !== "false";
				} catch {}
				const selected = Array.from(panel.querySelectorAll("input[name=\"interfaceMode\"]")).find((input) => input.value === preference);
				if (selected) {
					selected.checked = true;
					selected.focus();
				}
			}
			function positionInterfacePopover() {
				const shell = document.getElementById("viewShell").getBoundingClientRect();
				const anchor = document.getElementById("interfaceBtn").getBoundingClientRect();
				const panel = document.getElementById("interfacePopover");
				const top = Math.max(8, Math.min(anchor.bottom - shell.top + 6, shell.height - 120));
				panel.style.top = top + "px";
				panel.style.right = Math.max(12, Math.min(shell.right - anchor.right, shell.width - panel.offsetWidth - 12)) + "px";
				panel.style.maxHeight = Math.max(80, shell.height - top - 12) + "px";
			}
			function initInterfaceControls() {
				const state = window.__DSH_KLINE_INTERFACE__;
				if (!state) return;
				const button = document.getElementById("interfaceBtn");
				button.hidden = false;
				document.getElementById("interfaceFallbackBanner").hidden = state.preference !== "better-sidebar" || state.available;
				button.addEventListener("click", () => setInterfaceOpen(document.getElementById("interfacePopover").hidden));
				window.addEventListener("resize", () => {
					if (!document.getElementById("interfacePopover").hidden) positionInterfacePopover();
				});
				document.getElementById("interfaceCancel").addEventListener("click", () => setInterfaceOpen(false));
				document.getElementById("interfaceSave").addEventListener("click", () => {
					const selection = document.querySelector("input[name=\"interfaceMode\"]:checked")?.value;
					if (![
						"auto",
						"classic",
						"better-sidebar"
					].includes(selection)) return;
					try {
						window.localStorage.setItem("dsh-kline:display-mode:v1", selection);
						window.localStorage.setItem("dsh-kline:auto-open-after-analysis:v1", String(document.getElementById("interfaceAutoOpen").checked));
						acknowledgeInterface();
						window.location.reload();
					} catch {
						document.getElementById("interfaceSaveStatus").textContent = t("interfaceSaveFailed");
					}
				});
				document.getElementById("uiUpgradeClose").addEventListener("click", closeInterfaceUpgrade);
				document.getElementById("uiUpgradeKeep").addEventListener("click", closeInterfaceUpgrade);
				document.getElementById("uiUpgradeChoose").addEventListener("click", () => {
					closeInterfaceUpgrade();
					setInterfaceOpen(true);
				});
				document.addEventListener("keydown", (event) => {
					const panel = [
						"interfacePopover",
						"uiUpgradeDialog",
						"welcomeDialog"
					].map((id) => document.getElementById(id)).find((node) => node && !node.hidden);
					if (!panel) return;
					if (event.key === "Escape") {
						event.preventDefault();
						event.stopImmediatePropagation();
						if (panel.id === "interfacePopover") setInterfaceOpen(false);
						else if (panel.id === "uiUpgradeDialog") closeInterfaceUpgrade();
						else closeWelcome();
					} else if (event.key === "Tab") {
						const focusable = Array.from(panel.querySelectorAll("button, input, a[href], select, [tabindex=\"0\"]")).filter((node) => !node.disabled && node.getClientRects().length);
						const first = focusable[0], last = focusable[focusable.length - 1];
						if (event.shiftKey && document.activeElement === first) {
							event.preventDefault();
							last?.focus();
						} else if (!event.shiftKey && document.activeElement === last) {
							event.preventDefault();
							first?.focus();
						}
					}
				}, true);
			}
			function renderHelpPopover() {
				const el = document.getElementById("helpPopover");
				if (!el) return;
				el.innerHTML = `<ol class="settings-list"><li>${escapeHtml(t("helpStepOne"))}</li><li>${escapeHtml(t("helpStepTwo"))}</li><li>${escapeHtml(t("helpStepThree"))}</li><li>${escapeHtml(t("helpStepFour"))}</li></ol><div class="help-examples"><div class="settings-info-title">${escapeHtml(t("helpExamplesTitle"))}</div><code>${escapeHtml(t("helpExampleOne"))}</code><code>${escapeHtml(t("helpExampleTwo"))}</code><code>${escapeHtml(t("helpExampleThree"))}</code><code>${escapeHtml(t("helpExampleFour"))}</code></div><p class="settings-link-row"><a href="${escapeHtml(ftshareWebsiteUrl("help"))}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("ftshareWebsite"))}</a> · <a href="${escapeHtml(ftshareReferralUrl(FTSHARE_DOCS_URL, "help-docs"))}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("ftshareDocs"))}</a></p>`;
			}
			function showSettingsSection(section = "") {
				const menu = document.getElementById("settingsMenuList");
				if (!menu) return;
				const requested = section ? document.getElementById(`settingsSection${section[0].toUpperCase()}${section.slice(1)}`) : null;
				const target = requested && !requested.hidden ? null : requested;
				const targetButton = target ? [...menu.querySelectorAll("[data-settings-section]")].find((el) => el.dataset.settingsSection === section) : null;
				if (target && targetButton) targetButton.after(target);
				menu.hidden = false;
				document.querySelectorAll(".settings-section").forEach((el) => {
					el.hidden = target ? el !== target : true;
				});
				document.querySelectorAll("[data-settings-section]").forEach((el) => {
					el.setAttribute("aria-expanded", String(Boolean(target && el.dataset.settingsSection === section)));
					el.setAttribute("aria-controls", `settingsSection${el.dataset.settingsSection[0].toUpperCase()}${el.dataset.settingsSection.slice(1)}`);
				});
				if (section === "source" && target) refreshDataSourceStatus().catch(console.warn);
			}
			function mountSettingsRail() {
				const shell = document.getElementById("viewShell");
				const rail = document.getElementById("settingsPopover");
				if (shell && rail && rail.parentElement !== shell) shell.appendChild(rail);
			}
			function safeSourceUrl(value) {
				try {
					const url = new URL(String(value || ""));
					return url.protocol === "https:" && url.host ? url.href : "";
				} catch {
					return "";
				}
			}
			function marketDataSourcePresentation(source, sourceUrl = "") {
				const raw = String(source || "mcp").trim();
				const value = raw.toLowerCase().replace(/[ _]/g, "-");
				if ([
					"ftshare",
					"ftshare-sdk",
					"ftshare-python-sdk"
				].includes(value)) return {
					label: "FTShare",
					url: FTSHARE_SDK_URL
				};
				if (["ftshare-mcp", "ftsharemcp"].includes(value)) return {
					label: "FTShare-MCP",
					url: FTSHARE_MCP_URL
				};
				if ([
					"eastmoney-free",
					"eastmoneyfree",
					"eastmoney_free"
				].includes(value)) return {
					label: t("sourceEastmoneyFree"),
					url: "https://quote.eastmoney.com/"
				};
				if ([
					"tencent-free",
					"tencentfree",
					"tencent_free"
				].includes(value)) return {
					label: t("sourceTencentFree"),
					url: "https://gu.qq.com/"
				};
				if ([
					"baostock-free",
					"baostockfree",
					"baostock_free"
				].includes(value)) return {
					label: viewLanguage === "zh" ? "BaoStock 免费历史行情" : "BaoStock free history",
					url: "https://www.baostock.com/"
				};
				if (value === "mock") return {
					label: "Mock",
					url: ""
				};
				if (value === "mcp") return {
					label: "MCP",
					url: safeSourceUrl(sourceUrl)
				};
				return {
					label: raw.slice(0, 120),
					url: safeSourceUrl(sourceUrl)
				};
			}
			function marketDataSourceMarkup(source, sourceUrl = "") {
				const presentation = marketDataSourcePresentation(source, sourceUrl);
				if (!presentation.url) return `<strong>${escapeHtml(presentation.label)}</strong>`;
				return `<a class="data-source-link" href="${escapeHtml(ftshareReferralUrl(presentation.url, "data-source"))}" target="_blank" rel="noopener noreferrer">${escapeHtml(presentation.label)}</a>`;
			}
			function renderSettingsSource() {
				const el = document.getElementById("settingsSourceStatus");
				if (!el) return;
				const title = document.getElementById("settingsCurrentChartTitle");
				if (title) title.textContent = viewLanguage === "zh" ? "当前图数据" : "Current chart data";
				const status = chartDataStatus === "unavailable" ? t("sourceUnavailable") : t("sourceConnected");
				const updated = chartDataUpdatedAt > 0 ? ` · ${escapeHtml(t("marketUpdated"))} ${escapeHtml(t("beijingTime"))} ${escapeHtml(formatTickerUpdatedAt(chartDataUpdatedAt))}` : "";
				el.innerHTML = `${marketDataSourceMarkup(chartDataSource, chartDataSourceUrl)} · ${escapeHtml(status)}${updated}`;
			}
			let lastFtshareSourceData = null;
			let ftshareConfigResultForLocale = null;
			let ftshareTestResultForLocale = null;
			function setFtshareConfigStatus(message = "", state = "", result = null) {
				ftshareConfigResultForLocale = result;
				const el = document.getElementById("ftshareConfigStatus");
				if (!el) return;
				el.className = `settings-provider-status${state ? ` ${state}` : ""}`;
				el.textContent = message;
			}
			function setFtshareTestStatus(message = "", state = "", result = null) {
				ftshareTestResultForLocale = result;
				const el = document.getElementById("ftshareTestStatus");
				if (!el) return;
				el.className = `settings-provider-status${state ? ` ${state}` : ""}`;
				el.textContent = message;
			}
			function ftshareResultMessage(data, fallbackKey = "ftshareConfigFailed") {
				const daily = data?.capabilities?.daily;
				const minute = data?.capabilities?.minute;
				if (data?.ok) {
					if (!data.capabilities) return t(data.persistent ? "ftshareConfiguredSaved" : "ftshareConfigured");
					if (daily === "available" && minute === "available") return t("ftshareProbeBoth");
					if (daily === "available" && minute === "auth_required") return t("ftshareProbeDailyKey");
					if (daily === "available" && ["insufficient_quota", "capability_limited"].includes(minute)) return t("ftshareProbeDailyPlan");
					return t(daily === "available" ? "ftshareProbeDailyOnly" : "ftshareProbeNone");
				}
				if (data?.configured === false && [
					"auth_required",
					"rate_limited",
					"invalid_key"
				].includes(data?.error)) return t("ftshareNoKeyConnection");
				const key = {
					invalid_key: "ftshareProbeInvalidKey",
					invalid_api_key: "ftshareProbeInvalidKey",
					auth_required: "ftshareProbeAuthRequired",
					capability_limited: "ftshareProbePlanLimited",
					insufficient_quota: "ftshareProbePlanLimited",
					rate_limited: "ftshareProbeRateLimited",
					upstream_error: "ftshareProbeUnavailable",
					upstream_unavailable: "ftshareProbeUnavailable",
					ftshare_not_installed: "ftshareProbeMissingSdk",
					empty_daily_data: "ftshareProbeNone",
					credential_persist_failed: "ftshareProbeSaveFailed",
					external_credential_managed: "ftshareProbeExternalKey"
				}[data?.error] || fallbackKey;
				return viewLanguage === "zh" && data?.message ? String(data.message) : t(key);
			}
			function ftshareConfigErrorMessage(error) {
				const raw = String(error?.message || error || "").trim();
				if (/unsupported_chart_action|unsupported action:\s*(configure_ftshare|data_source_status|test_ftshare_connection)/i.test(raw)) return viewLanguage === "zh" ? "温馨提示：当前 dsh Web 尚未启用配置功能，请重启 dsh Web 后刷新页面。" : "Notice: configuration is not enabled in this dsh Web instance yet. Restart dsh Web and refresh the page.";
				return raw && (viewLanguage === "zh" || !/[\u3400-\u9fff]/.test(raw)) ? raw : t("ftshareConfigFailed");
			}
			function renderDataSourceStatus(data) {
				lastFtshareSourceData = data;
				const provider = data?.providers?.ftshare || {};
				const status = document.getElementById("ftshareAdapterStatus");
				if (!status) return;
				const credentialSource = provider.credential_source || (provider.configured ? provider.persistent ? "plugin_store" : "session" : "none");
				const labelBySource = {
					environment: "ftshareStatusEnvironment",
					external_file: "ftshareStatusExternalFile",
					settings_bridge: "ftshareStatusSettingsBridge",
					plugin_store: "ftshareStatusConfiguredSaved",
					session: "ftshareStatusSession",
					none: "ftshareStatusAnonymous"
				};
				const hintBySource = {
					environment: "ftshareHintEnvironment",
					external_file: "ftshareHintExternalFile",
					settings_bridge: "ftshareHintSettingsBridge",
					plugin_store: "ftshareHintPluginStore",
					session: "ftshareHintSession",
					none: "ftshareHintAnonymous"
				};
				const label = provider.available ? t(labelBySource[credentialSource] || labelBySource.none) : t("ftshareStatusMissing");
				status.innerHTML = `${marketDataSourceMarkup("ftshare")} · ${escapeHtml(label)}`;
				const hint = document.getElementById("ftshareAdapterHint");
				if (hint) hint.textContent = t(hintBySource[credentialSource] || hintBySource.none);
				const clearButton = document.getElementById("ftshareClearBtn");
				if (clearButton) {
					const canClear = provider.can_clear === true || provider.can_clear === void 0 && credentialSource === "plugin_store";
					clearButton.disabled = !canClear;
					clearButton.title = canClear ? t("clearConfig") : t(hintBySource[credentialSource] || hintBySource.none);
				}
				const capabilities = provider.capabilities || {};
				const setCapabilityState = (id, value) => {
					const element = document.getElementById(id);
					if (!element || value === void 0) return;
					element.textContent = value === "available" ? t("capAvailable") : value === "insufficient_quota" || value === "capability_limited" || value === "auth_required" ? t("capLocked") : t("capNotTested");
					element.classList.toggle("capability-limited", value !== "available");
				};
				setCapabilityState("capDailyState", capabilities.daily);
				setCapabilityState("capMinuteState", capabilities.minute);
				applyIndexCompareCapability(data);
			}
			async function refreshDataSourceStatus() {
				try {
					const result = await callTool("data_source_status", {});
					const data = result?.structuredContent || result || {};
					if (data.ok) {
						renderSettingsSource();
						renderDataSourceStatus(data);
					}
				} catch (error) {
					setFtshareTestStatus(ftshareConfigErrorMessage(error), "error");
				}
			}
			function applyIndexCompareCapability(data) {
				const supported = (data?.providers?.ftshare || {}).index_kline === true;
				const note = supported ? "" : t("compareIndexUnavailable");
				document.querySelectorAll("[data-compare-symbol]").forEach((button) => {
					button.disabled = !supported;
					button.classList.toggle("data-unavailable", !supported);
					button.title = note;
					button.setAttribute("aria-disabled", String(!supported));
				});
			}
			async function refreshIndexCompareCapability() {
				try {
					const result = await callTool("data_source_status", {});
					const data = result?.structuredContent || result || {};
					if (data.ok) applyIndexCompareCapability(data);
				} catch {
					applyIndexCompareCapability({});
				}
			}
			async function configureFtshareFromSettings() {
				const input = document.getElementById("ftshareApiKeyInput");
				const button = document.getElementById("ftshareConfigureBtn");
				const value = String(input?.value || "").trim();
				if (!value) {
					setFtshareConfigStatus(t("ftshareConfigInvalid"), "error");
					input?.focus();
					return;
				}
				if (button) button.disabled = true;
				setFtshareConfigStatus(t("ftshareConfigTesting"));
				try {
					const result = await callTool("configure_ftshare", {
						api_key: value,
						test_connection: true,
						persist: document.getElementById("ftsharePersistInput")?.checked !== false
					});
					const data = result?.structuredContent || result || {};
					if (!data.ok) {
						setFtshareConfigStatus(ftshareResultMessage(data), "error", data);
						return;
					}
					if (input) input.value = "";
					setFtshareConfigStatus(ftshareResultMessage(data), "success", data);
					setFtshareTestStatus(ftshareResultMessage(data), "success", data);
					renderDataSourceStatus({ providers: { ftshare: {
						available: true,
						configured: true,
						persistent: Boolean(data.persistent),
						credential_source: data.credential_source,
						can_clear: Boolean(data.can_clear),
						capabilities: data.capabilities || {}
					} } });
					chartDataSource = "ftshare";
					chartDataSourceUrl = FTSHARE_SDK_URL;
					renderSettingsSource();
					if (currentSymbol) renderLocalChartWithFeedback().catch(console.warn);
				} catch (error) {
					setFtshareConfigStatus(ftshareConfigErrorMessage(error), "error");
				} finally {
					if (button) button.disabled = false;
				}
			}
			async function clearFtshareFromSettings() {
				const button = document.getElementById("ftshareClearBtn");
				if (button) button.disabled = true;
				try {
					const result = await callTool("configure_ftshare", {
						api_key: "",
						test_connection: false
					});
					const data = result?.structuredContent || result || {};
					if (!data.ok) throw new Error(data.error || data.message || t("ftshareConfigFailed"));
					const input = document.getElementById("ftshareApiKeyInput");
					if (input) input.value = "";
					setFtshareConfigStatus(t("ftshareCleared"), "success");
					setFtshareTestStatus(t("ftshareCleared"), "success");
					await refreshDataSourceStatus();
					if (currentSymbol) renderLocalChartWithFeedback().catch(console.warn);
				} catch (error) {
					setFtshareConfigStatus(ftshareConfigErrorMessage(error), "error");
				} finally {
					if (button) button.disabled = false;
				}
			}
			function updateChartDataState(meta, stale = false) {
				const data = meta && typeof meta === "object" ? meta : {};
				if (data.source) {
					chartDataSource = String(data.source);
					chartDataSourceUrl = safeSourceUrl(data.source_url || data.sourceUrl);
				}
				if (Number.isFinite(Number(data.updated_at))) chartDataUpdatedAt = Number(data.updated_at);
				else if (!chartDataUpdatedAt) chartDataUpdatedAt = Math.floor(Date.now() / 1e3);
				if (data.status) chartDataStatus = String(data.status);
				else if (chartDataStatus === "unavailable") chartDataStatus = "delayed";
				if (data.market_status) String(data.market_status);
				chartDataRangeFallback = String(data.range_fallback || data.rangeFallback || "");
				if (typeof data.exchange_timezone === "string" && data.exchange_timezone) {
					exchangeTimezone = data.exchange_timezone;
					try {
						kchart?.setTimezone?.(exchangeTimezone);
					} catch (error) {
						console.warn("chart timezone", error);
					}
				}
				chartDataStale = Boolean(stale);
				if (!chartDataStale && chartDataRetryTimer) {
					window.clearTimeout(chartDataRetryTimer);
					chartDataRetryTimer = null;
				}
				renderMarketDataStatus();
			}
			function renderMarketDataStatus() {
				const el = document.getElementById("marketDataStatus");
				renderSettingsSource();
				if (!el) return;
				const rangeFallback = chartDataRangeFallback ? t("intradayRangeFallback").replace("{range}", chartDataRangeFallback.toUpperCase()) : "";
				const notice = chartDataStale ? t("retrying") : chartDataStatus === "unavailable" && currentSymbol ? t("sourceUnavailable") : rangeFallback;
				el.hidden = !notice;
				el.textContent = notice || "";
			}
			function scheduleChartDataRetry() {
				if (!chartDataStale || !currentSymbol || chartDataRetryTimer) return;
				chartDataRetryTimer = window.setTimeout(() => {
					chartDataRetryTimer = null;
					if (chartDataStale && currentSymbol) refreshMarketData(true).catch(() => {});
				}, CHART_DATA_RETRY_MS);
			}
			async function refreshMarketData(isRetry = false) {
				const informationPage = typeof activeSecurityTab !== "undefined" && ["news", "company"].includes(activeSecurityTab);
				if (chartDataRefreshInFlight || informationPage && securityWorkspaceLoading) return;
				chartDataRefreshInFlight = true;
				renderMarketDataStatus();
				renderMarketTicker();
				if (!isRetry) setChartStatus(t("refreshing"));
				try {
					if (!isRetry && informationPage && currentSymbol) {
						await retrySecurityWorkspace();
						return;
					}
					const updates = [loadMarketTicker()];
					if (currentSymbol) {
						updates.push(openSymbol(currentSymbol, currentName, {
							preserveOnFailure: true,
							showLoading: !isRetry,
							refresh: !isRetry,
							skipWorkspace: !isRetry
						}));
						if (!isRetry) {
							updates.push(loadSecurityWorkspace(currentSymbol, currentName, true));
							if (typeof activeSecurityTab !== "undefined" && activeSecurityTab === "market" && typeof loadMarketPulse === "function") updates.push(loadMarketPulse(true));
							if (typeof activeSecurityTab !== "undefined" && activeSecurityTab === "sector" && typeof loadSecurityIntelligence === "function") updates.push(loadSecurityIntelligence(currentSymbol, currentName, true));
						}
					} else if (!isRetry && typeof activeSecurityTab !== "undefined" && activeSecurityTab === "market" && typeof loadMarketPulse === "function") updates.push(loadMarketPulse(true));
					await Promise.all(updates);
				} finally {
					chartDataRefreshInFlight = false;
					renderMarketDataStatus();
					renderMarketTicker();
					if (!isRetry) window.setTimeout(() => setChartStatus(""), 900);
				}
			}
			function marketRefreshButtonMarkup() {
				const informationLoading = typeof activeSecurityTab !== "undefined" && ["news", "company"].includes(activeSecurityTab) && securityWorkspaceLoading;
				const loading = chartDataRefreshInFlight || informationLoading;
				const title = loading ? t("refreshing") : t("refresh");
				return `<button class="btn icon-btn market-data-refresh ${loading ? "loading" : ""}" id="refreshMarketDataBtn" type="button" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" aria-busy="${loading}" ${loading ? "disabled" : ""}>${reloadIconMarkup()}</button>`;
			}
			function renderMarketTicker() {
				const bar = document.getElementById("marketTicker");
				const track = document.getElementById("marketTickerTrack");
				const meta = document.getElementById("marketTickerMeta");
				const valid = Array.isArray(marketTickerItems) ? marketTickerItems.filter((item) => Number.isFinite(Number(item?.close)) && Number.isFinite(Number(item?.change_pct))) : [];
				if (!bar || !track || !meta) return;
				if (!valid.length) {
					track.innerHTML = `<span class="ticker-placeholder">${escapeHtml(t("marketTickerUnavailable"))}</span>`;
					meta.innerHTML = marketRefreshButtonMarkup();
					bar.classList.add("visible", "placeholder");
					document.getElementById("viewShell")?.classList.add("ticker-visible");
					reportSize();
					return;
				}
				track.innerHTML = valid.map((item) => {
					const change = Number(item.change_pct);
					const direction = change >= 0 ? "up" : "down";
					const symbol = String(item.symbol || "");
					const name = String(item.name || item.symbol || "");
					const openTitle = symbol ? t("openIndexChart").replace("{name}", name) : "";
					return `<button type="button" class="ticker-item" data-ticker-symbol="${escapeHtml(symbol)}" data-ticker-name="${escapeHtml(name)}" ${symbol ? `title="${escapeHtml(openTitle)}"` : ""} aria-label="${escapeHtml(symbol ? `${openTitle}` : "")}"><span class="ticker-market">${escapeHtml(item.market || "")}</span><span class="ticker-name">${escapeHtml(name)}</span><span class="ticker-price">${formatTickerNumber(item.close)}</span><span class="ticker-change ${direction}">${change >= 0 ? "+" : ""}${change.toFixed(2)}%</span></button>`;
				}).join("");
				track.classList.toggle("clickable", valid.some((item) => item.symbol));
				const label = tickerStatusLabel(marketTickerStatus, marketTickerStale);
				const indexTime = formatTickerUpdatedAt(marketTickerUpdatedAt);
				meta.innerHTML = `<span title="${escapeHtml(`${t("marketIndices")} · ${t("marketUpdated")} ${t("beijingTime")} ${indexTime}`)}">${escapeHtml(t("marketIndices"))} · ${escapeHtml(indexTime)}</span>` + (label ? `<span class="ticker-state ${marketTickerStale ? "stale" : escapeHtml(marketTickerStatus)}">${escapeHtml(label)}</span>` : "") + marketRefreshButtonMarkup();
				bar.classList.add("visible");
				bar.classList.remove("placeholder");
				document.getElementById("viewShell")?.classList.add("ticker-visible");
				reportSize();
				window.requestAnimationFrame(() => {
					track.classList.toggle("scrolling", track.scrollWidth > bar.clientWidth - meta.clientWidth);
				});
			}
			async function loadMarketTicker() {
				if (marketTickerRefreshInFlight) return;
				marketTickerRefreshInFlight = true;
				const itemsBySymbol = new Map(marketTickerItems.map((item) => [String(item?.symbol || "").toUpperCase(), item]));
				const missingBySymbol = new Map(marketTickerMissing.map((item) => [String(item?.symbol || "").toUpperCase(), item]));
				marketTickerPendingSymbols = new Set(MARKET_INDEX_SLOTS.map((item) => item.symbol));
				const publishBatch = () => {
					marketTickerItems = MARKET_INDEX_SLOTS.map((slot) => itemsBySymbol.get(slot.symbol)).filter(Boolean);
					marketTickerMissing = MARKET_INDEX_SLOTS.map((slot) => missingBySymbol.get(slot.symbol)).filter(Boolean);
					renderMarketTicker();
					if (activeSecurityTab === "market") renderMarketWorkspace();
				};
				publishBatch();
				try {
					for (const symbols of MARKET_TICKER_BATCHES) try {
						const result = await callTool("market_ticker", { symbols });
						const structured = result?.structuredContent || result || {};
						const valid = structured.ok === false ? [] : Array.isArray(structured.items) ? structured.items.filter((item) => Number.isFinite(Number(item?.close)) && Number.isFinite(Number(item?.change_pct))) : [];
						const missing = Array.isArray(structured.missing) ? structured.missing : [];
						valid.forEach((item) => {
							const symbol = String(item.symbol || "").toUpperCase();
							if (symbol) {
								itemsBySymbol.set(symbol, item);
								missingBySymbol.delete(symbol);
							}
						});
						missing.forEach((item) => {
							const symbol = String(item?.symbol || "").toUpperCase();
							if (symbol && !itemsBySymbol.has(symbol)) missingBySymbol.set(symbol, item);
						});
						if (valid.length) {
							marketTickerUpdatedAt = Number(structured.updated_at) || Math.floor(Date.now() / 1e3);
							marketTickerStatus = structured.status === "closed" ? "closed" : "delayed";
							marketTickerSource = String(structured.source || marketTickerSource);
							marketTickerStale = false;
						}
					} catch {
						symbols.forEach((symbol) => {
							if (!itemsBySymbol.has(symbol)) {
								const slot = MARKET_INDEX_SLOTS.find((item) => item.symbol === symbol);
								if (slot) missingBySymbol.set(symbol, slot);
							}
						});
						if (itemsBySymbol.size) marketTickerStale = true;
					} finally {
						symbols.forEach((symbol) => marketTickerPendingSymbols.delete(symbol));
						publishBatch();
					}
				} finally {
					marketTickerRefreshInFlight = false;
					marketTickerInitialized = true;
					publishBatch();
				}
			}
			function startMarketTickerRefresh() {
				loadMarketTicker().catch(() => {});
				if (marketTickerRefreshTimer) return;
				marketTickerRefreshTimer = window.setInterval(() => loadMarketTicker().catch(() => {}), MARKET_TICKER_REFRESH_MS);
			}
			async function openTickerSymbolChart(symbol, name) {
				if (!symbol) return;
				const remembered = workspaceTabForSymbol(resolveSymbolIdentity(symbol, name).symbol || symbol);
				if (remembered && remembered.id !== activeWorkspaceTabId) {
					closeSearchResults();
					await selectWorkspaceTab(remembered.id);
					setSecurityTab("chart");
					return;
				}
				setSecurityTab("chart");
				if (isIntradayRange()) await setRange("1y");
				await openSymbol(symbol, name);
			}
			async function openLauncherDefaultChart() {
				const launcher = window.__DSH_CHART_SESSION__ || {};
				if (launcher.workspace_mode !== "launcher" || currentSymbol || openingSymbol) return false;
				const symbol = String(launcher.default_symbol || "").trim();
				if (!symbol) return false;
				await openTickerSymbolChart(symbol, String(launcher.default_name || symbol));
				return true;
			}
			function workspaceTabId(payload) {
				const symbol = String(payload?.symbol || "").trim();
				if (!symbol) return "";
				return symbol;
			}
			function renderWorkspaceTabs() {
				const el = document.getElementById("workspaceTabs");
				const bar = document.getElementById("workspaceTabbar");
				if (!el || !bar) return;
				bar.hidden = workspaceTabs.length < 2;
				el.innerHTML = workspaceTabs.map((tab) => {
					const active = tab.id === activeWorkspaceTabId;
					const timeLabel = `${rangeLabel(tab.rangeKey)} · ${tab.sourceInterval === "minute" ? t("intraday") : t(tab.interval || "day")}`;
					const label = `${tab.name || tab.symbol} · ${tab.symbol} · ${timeLabel}`;
					return `<div class="workspace-tab ${active ? "active" : ""}" role="presentation"><button class="workspace-tab-select" type="button" role="tab" aria-selected="${active}" data-tab-id="${escapeHtml(tab.id)}" title="${escapeHtml(label)}">${escapeHtml(tab.name || tab.symbol)} <span class="muted">${escapeHtml(timeLabel)}</span></button><button class="workspace-tab-close" type="button" data-close-tab-id="${escapeHtml(tab.id)}" aria-label="${escapeHtml(t("closeTab"))}" title="${escapeHtml(t("closeTab"))}">&times;</button></div>`;
				}).join("");
			}
			function rememberWorkspaceTab(payload) {
				const id = workspaceTabId(payload);
				if (!id) return;
				const existing = workspaceTabs.find((item) => item.id === id);
				const tab = {
					id,
					symbol: String(currentSymbol || payload.symbol),
					name: String(currentName || payload.name || payload.symbol),
					rangeKey: String(payload.range_key || currentRangeKey),
					interval: String(payload.interval || currentInterval || "day"),
					payload,
					sourceRows: sourceCandles.slice(),
					sourceInterval: sourceCandleInterval,
					sourceIntervalValue: typeof sourceCandleIntervalValue === "undefined" ? null : sourceCandleIntervalValue,
					sourceDataMeta: localChartDataMeta,
					workspace: currentSymbol === id ? securityWorkspaceData : existing?.workspace || null,
					workspaceLoading: currentSymbol === id ? securityWorkspaceLoading : Boolean(existing?.workspaceLoading),
					intelligence: currentSymbol === id ? securityIntelligenceData : existing?.intelligence || null,
					intelligenceLoading: currentSymbol === id ? securityIntelligenceLoading : Boolean(existing?.intelligenceLoading),
					securityTab: currentSymbol === id ? activeSecurityTab : existing?.securityTab || "chart",
					companyTab: currentSymbol === id ? activeCompanyTab : existing?.companyTab || "overview"
				};
				const oldIndex = workspaceTabs.findIndex((item) => item.id === id);
				if (oldIndex >= 0) workspaceTabs.splice(oldIndex, 1, tab);
				else {
					workspaceTabs.push(tab);
					if (workspaceTabs.length > 8) workspaceTabs.shift();
				}
				activeWorkspaceTabId = id;
				renderWorkspaceTabs();
				saveWorkspacePreferences();
			}
			async function selectWorkspaceTab(id) {
				const tab = workspaceTabs.find((item) => item.id === id);
				if (!tab || tab.id === activeWorkspaceTabId) return;
				clearRangePick();
				activeWorkspaceTabId = tab.id;
				currentRangeKey = tab.rangeKey || currentRangeKey;
				currentInterval = tab.payload?.interval || currentInterval;
				currentAdjust = typeof tab.payload?.adjust === "string" ? tab.payload.adjust : "";
				if (Array.isArray(tab.sourceRows) && tab.sourceRows.length) sourceCandles = tab.sourceRows.slice();
				sourceCandleInterval = tab.sourceInterval || currentInterval;
				sourceCandleIntervalValue = Number.isInteger(tab.sourceIntervalValue) && tab.sourceIntervalValue >= 1 && tab.sourceIntervalValue <= 240 ? tab.sourceIntervalValue : null;
				localChartDataMeta = tab.sourceDataMeta || null;
				securityWorkspaceRequestId += 1;
				securityWorkspaceData = tab.workspace || null;
				securityWorkspaceLoading = Boolean(tab.workspaceLoading);
				securityIntelligenceRequestId += 1;
				securityIntelligenceData = tab.intelligence || null;
				securityIntelligenceLoading = Boolean(tab.intelligenceLoading);
				const savedCompanyTab = [
					"overview",
					"financials",
					"holders"
				].includes(tab.companyTab) ? tab.companyTab : "overview";
				activeSecurityTab = [
					"overview",
					"financials",
					"holders",
					"company"
				].includes(tab.securityTab) ? "company" : [
					"market",
					"dragon",
					"chart",
					"sector",
					"news"
				].includes(tab.securityTab) ? tab.securityTab : "chart";
				activeCompanyTab = savedCompanyTab;
				syncTimeControls();
				renderWorkspaceTabs();
				rememberAnalysisCommands(tab.payload);
				await handleToolResult({ structuredContent: tab.payload });
				await syncRenderedChartView(tab.payload);
				if (!tab.workspace && !tab.workspaceLoading) loadSecurityWorkspace(tab.symbol, tab.name).catch(console.warn);
				if (activeSecurityTab === "market" && !marketPulseData && !marketPulseLoading) loadMarketPulse().catch(console.warn);
				if (activeSecurityTab === "sector" && !tab.intelligence && !tab.intelligenceLoading) loadSecurityIntelligence(tab.symbol, tab.name).catch(console.warn);
			}
			async function closeWorkspaceTab(id) {
				const index = workspaceTabs.findIndex((item) => item.id === id);
				if (index < 0) return;
				const wasActive = workspaceTabs[index].id === activeWorkspaceTabId;
				workspaceTabs.splice(index, 1);
				if (!workspaceTabs.length) {
					activeWorkspaceTabId = "";
					renderWorkspaceTabs();
					return;
				}
				const next = workspaceTabs[Math.min(index, workspaceTabs.length - 1)];
				if (wasActive) activeWorkspaceTabId = "";
				renderWorkspaceTabs();
				if (wasActive) await selectWorkspaceTab(next.id);
			}
			function setSearchResults(results, query = "") {
				const el = document.getElementById("searchResults");
				if (!el) return;
				const rows = Array.isArray(results) ? results.slice(0, 12) : [];
				symbolSearchResults = rows;
				symbolSearchActiveIndex = rows.length ? 0 : -1;
				if (!rows.length) el.innerHTML = `<div class="search-empty">${escapeHtml(query ? t("noResults") : "")}</div>`;
				else el.innerHTML = rows.map((item, index) => {
					const change = Number(item.change_rate);
					const quoteClass = Number.isFinite(change) ? change >= 0 ? "up" : "down" : "";
					const quote = Number.isFinite(change) ? `${change >= 0 ? "+" : ""}${(change * 100).toFixed(2)}%` : "";
					return `<button class="search-result" type="button" role="option" aria-selected="${index === symbolSearchActiveIndex}" data-search-index="${index}" data-symbol="${escapeHtml(item.symbol || "")}" data-name="${escapeHtml(item.name || item.symbol || "")}"><span class="search-result-name">${escapeHtml(item.name || item.symbol || "")}</span><span class="search-result-quote ${quoteClass}">${escapeHtml(quote)}</span><span class="search-result-symbol">${escapeHtml(item.symbol || "")}</span><span class="search-result-symbol">${escapeHtml(item.board || "")}</span></button>`;
				}).join("");
				el.classList.add("open");
			}
			function setCompareSearchResults(results, message = "") {
				const el = document.getElementById("compareSearchResults");
				if (!el) return;
				compareSearchResults = (Array.isArray(results) ? results : []).filter((item) => item?.symbol && item.symbol !== currentSymbol).slice(0, 8);
				compareSearchActiveIndex = compareSearchResults.length ? 0 : -1;
				el.innerHTML = compareSearchResults.length ? compareSearchResults.map((item, index) => `<button class="search-result" type="button" role="option" aria-selected="${index === 0}" data-compare-search-index="${index}"><span class="search-result-name">${escapeHtml(item.name || item.symbol)}</span><span class="search-result-symbol">${escapeHtml(item.symbol)}</span></button>`).join("") : message ? `<div class="search-empty">${escapeHtml(message)}</div>` : "";
				el.classList.toggle("open", Boolean(compareSearchResults.length || message));
			}
			function closeCompareSearchResults() {
				compareSearchRequestId++;
				if (compareSearchDebounceTimer) window.clearTimeout(compareSearchDebounceTimer);
				compareSearchDebounceTimer = null;
				setCompareSearchResults();
			}
			function moveCompareSearchSelection(delta) {
				if (!compareSearchResults.length) return;
				compareSearchActiveIndex = (compareSearchActiveIndex + delta + compareSearchResults.length) % compareSearchResults.length;
				document.querySelectorAll("[data-compare-search-index]").forEach((option) => option.setAttribute("aria-selected", String(Number(option.dataset.compareSearchIndex) === compareSearchActiveIndex)));
			}
			async function searchComparisonSymbols(query) {
				const q = String(query || "").trim();
				if (!q) {
					closeCompareSearchResults();
					return;
				}
				const requestId = ++compareSearchRequestId;
				const current = () => requestId === compareSearchRequestId && document.getElementById("compareSymbolInput")?.value.trim() === q;
				const local = cachedSymbolSearch(q);
				setCompareSearchResults(local, local.length ? "" : t("searching"));
				try {
					const result = await callTool("search_symbols", {
						query: q,
						limit: 8
					}, { timeoutMs: 5e3 });
					const data = result?.structuredContent || result || {};
					if (result?.isError || !data.ok) throw new Error(data.message || data.error || t("searchUnavailable"));
					if (!current()) return;
					const matches = mergeSearchResults(data.results, q);
					cacheSymbolSearch(q, matches);
					setCompareSearchResults(matches, matches.length ? "" : t("noResults"));
				} catch {
					if (current()) setCompareSearchResults(local, local.length ? "" : t("searchUnavailable"));
				}
			}
			function scheduleComparisonSearch() {
				if (compareSearchDebounceTimer) window.clearTimeout(compareSearchDebounceTimer);
				compareSearchRequestId++;
				const q = document.getElementById("compareSymbolInput")?.value.trim() || "";
				if (!q) {
					closeCompareSearchResults();
					return;
				}
				compareSearchDebounceTimer = window.setTimeout(() => searchComparisonSymbols(q).catch(console.warn), /^[a-z]+$/i.test(q) ? 700 : 260);
			}
			function closeSearchResults() {
				symbolSearchRequestId += 1;
				if (symbolSearchDebounceTimer) window.clearTimeout(symbolSearchDebounceTimer);
				symbolSearchDebounceTimer = null;
				const el = document.getElementById("searchResults");
				if (el) {
					el.classList.remove("open");
					el.innerHTML = "";
				}
				symbolSearchResults = [];
				symbolSearchActiveIndex = -1;
			}
			function loadSymbolDirectory() {
				try {
					const current = JSON.parse(window.localStorage?.getItem(SYMBOL_DIRECTORY_STORAGE_KEY) || "null");
					const legacy = current?.version === 3 && Array.isArray(current.items) ? null : JSON.parse(window.localStorage?.getItem(LEGACY_SYMBOL_DIRECTORY_STORAGE_KEY) || "null");
					const saved = current?.version === 3 && Array.isArray(current.items) ? current : legacy;
					if (!saved || saved.version !== 3 || !Array.isArray(saved.items)) return;
					symbolDirectory = saved.items.filter((item) => item?.symbol && item?.name).slice(0, 5e4);
					symbolDirectoryExpiresAt = Number(saved.expires_at) || 0;
					symbolDirectoryMeta = {
						source: String(saved.source || ""),
						provider_id: String(saved.provider_id || ""),
						source_version: String(saved.source_version || ""),
						coverage: saved.coverage && typeof saved.coverage === "object" ? saved.coverage : {},
						stale: Boolean(saved.stale),
						needs_external_refresh: Boolean(saved.needs_external_refresh)
					};
					if (saved === legacy) window.localStorage?.setItem(SYMBOL_DIRECTORY_STORAGE_KEY, JSON.stringify(saved));
				} catch {}
			}
			function saveSymbolDirectory(payload) {
				if (!Array.isArray(payload?.items)) return;
				symbolDirectory = payload.items.filter((item) => item?.symbol && item?.name).slice(0, 5e4);
				symbolDirectoryExpiresAt = Number(payload.expires_at) || 0;
				symbolDirectoryMeta = {
					source: String(payload.source || ""),
					provider_id: String(payload.provider_id || ""),
					source_version: String(payload.source_version || ""),
					coverage: payload.coverage && typeof payload.coverage === "object" ? payload.coverage : {},
					stale: Boolean(payload.stale),
					needs_external_refresh: Boolean(payload.needs_external_refresh)
				};
				try {
					window.localStorage?.setItem(SYMBOL_DIRECTORY_STORAGE_KEY, JSON.stringify({
						version: 3,
						updated_at: Number(payload.generated_at) || Math.floor(Date.now() / 1e3),
						expires_at: symbolDirectoryExpiresAt,
						items: symbolDirectory,
						...symbolDirectoryMeta
					}));
				} catch {}
				if (currentSymbol && currentCandles.length) {
					const resolved = resolveSymbolIdentity(currentSymbol, currentName);
					if (resolved.name && resolved.name !== currentName) {
						currentName = resolved.name;
						renderHeader(currentName, currentSymbol, currentCandles);
						renderWorkspaceTabs();
					}
				}
			}
			async function refreshSymbolDirectory({ force = false } = {}) {
				if (symbolDirectoryRefreshInFlight) return;
				if (!force && symbolDirectory.length && symbolDirectoryExpiresAt > Date.now() / 1e3) return;
				symbolDirectoryRefreshInFlight = true;
				try {
					const result = await callTool("symbol_directory", { refresh: force });
					const payload = result?.structuredContent || result || {};
					if (!result?.isError && payload.ok && Array.isArray(payload.items)) {
						saveSymbolDirectory(payload);
						const input = document.getElementById("symbolSearchInput");
						if (input && payload.needs_external_refresh) input.title = "证券目录已过期；仍可本地搜索，请由宿主刷新外部数据源。";
					}
				} catch (error) {
					console.info("symbol directory refresh deferred", error);
				} finally {
					symbolDirectoryRefreshInFlight = false;
				}
			}
			function scheduleSymbolDirectoryRefresh() {
				window.setTimeout(() => refreshSymbolDirectory().catch(() => {}), 0);
			}
			function searchResultMatches(item, normalizedQuery) {
				return [
					item?.symbol,
					item?.name,
					item?.aliases,
					item?.board
				].map((value) => String(value || "").toLocaleLowerCase()).join(" ").includes(normalizedQuery);
			}
			function enrichSymbolResults(results) {
				return (Array.isArray(results) ? results : []).map((item) => {
					const name = preferredSymbolName(directoryEntryForSymbol(item?.symbol)?.name, item?.name, item?.symbol);
					return {
						...item,
						symbol: normalizeSymbolInput(item?.symbol),
						name
					};
				}).filter((item) => item.symbol);
			}
			function localDirectorySearch(query) {
				const raw = String(query || "").trim().toLocaleLowerCase();
				const canonical = normalizeSymbolInput(query).toLocaleLowerCase();
				if (!raw) return [];
				return symbolDirectory.filter((item) => {
					const symbol = String(item?.symbol || "").toLocaleLowerCase();
					const name = String(item?.name || "").toLocaleLowerCase();
					const aliases = String(item?.aliases || "").toLocaleLowerCase();
					return symbol.includes(raw) || name.includes(raw) || aliases.includes(raw) || canonical && symbol.includes(canonical);
				}).sort((left, right) => {
					const leftText = `${left.symbol} ${left.name}`.toLocaleLowerCase();
					const rightText = `${right.symbol} ${right.name}`.toLocaleLowerCase();
					return Number(!leftText.startsWith(raw)) - Number(!rightText.startsWith(raw));
				}).slice(0, 12);
			}
			function mergeSearchResults(results, query) {
				const merged = enrichSymbolResults([...Array.isArray(results) ? results : [], ...localDirectorySearch(query)]);
				const seen = /* @__PURE__ */ new Set();
				return merged.filter((item) => {
					if (!item.symbol || seen.has(item.symbol)) return false;
					seen.add(item.symbol);
					return true;
				}).slice(0, 12);
			}
			function cacheSymbolSearch(query, results) {
				const key = String(query || "").trim().toLocaleLowerCase();
				if (!key || !Array.isArray(results)) return;
				symbolSearchCache.set(key, {
					at: Date.now(),
					results: results.slice(0, 12)
				});
				while (symbolSearchCache.size > SYMBOL_SEARCH_CACHE_MAX_ENTRIES) symbolSearchCache.delete(symbolSearchCache.keys().next().value);
			}
			function cachedSymbolSearch(query) {
				const key = String(query || "").trim().toLocaleLowerCase();
				if (!key) return [];
				const entry = symbolSearchCache.get(key);
				if (entry && Date.now() - entry.at > SYMBOL_SEARCH_CACHE_TTL_MS) symbolSearchCache.delete(key);
				const matches = symbolSearchCache.get(key)?.results || [];
				const localItems = [
					currentSymbol ? {
						symbol: currentSymbol,
						name: currentName || currentSymbol
					} : null,
					...watchlist,
					...workspaceTabs.map((tab) => ({
						symbol: tab.symbol,
						name: tab.name
					})),
					...marketTickerItems
				].filter(Boolean).filter((item) => searchResultMatches(item, key));
				const directoryMatches = symbolDirectory.filter((item) => searchResultMatches(item, key)).sort((left, right) => {
					const leftText = `${left.symbol} ${left.name}`.toLocaleLowerCase();
					const rightText = `${right.symbol} ${right.name}`.toLocaleLowerCase();
					return Number(!leftText.startsWith(key)) - Number(!rightText.startsWith(key));
				}).slice(0, 12);
				const seen = /* @__PURE__ */ new Set();
				return matches.concat(localItems, directoryMatches).filter((item) => {
					const symbol = String(item?.symbol || "");
					if (!symbol || seen.has(symbol)) return false;
					seen.add(symbol);
					return true;
				}).slice(0, 12);
			}
			function refreshSearchSelection() {
				document.querySelectorAll("[data-search-index]").forEach((button) => {
					button.setAttribute("aria-selected", String(Number(button.dataset.searchIndex) === symbolSearchActiveIndex));
				});
				document.querySelector(`[data-search-index="${symbolSearchActiveIndex}"]`)?.scrollIntoView?.({ block: "nearest" });
			}
			function moveSearchSelection(delta) {
				if (!symbolSearchResults.length) return;
				symbolSearchActiveIndex = (symbolSearchActiveIndex + delta + symbolSearchResults.length) % symbolSearchResults.length;
				refreshSearchSelection();
			}
			async function submitSearchSelection() {
				const selected = symbolSearchResults[symbolSearchActiveIndex];
				if (selected?.symbol) {
					await openTickerSymbolChart(selected.symbol, selected.name || selected.symbol);
					return;
				}
				await searchSymbols(document.getElementById("symbolSearchInput")?.value);
			}
			function scheduleSymbolSearch() {
				if (symbolSearchDebounceTimer) window.clearTimeout(symbolSearchDebounceTimer);
				symbolSearchDebounceTimer = null;
				symbolSearchRequestId += 1;
				const value = document.getElementById("symbolSearchInput")?.value || "";
				if (!String(value).trim()) {
					closeSearchResults();
					return;
				}
				const resultsEl = document.getElementById("searchResults");
				if (resultsEl) resultsEl.classList.remove("open");
				symbolSearchResults = [];
				symbolSearchActiveIndex = -1;
				const delay = /^[a-z]+$/i.test(String(value).trim()) ? 700 : 260;
				symbolSearchDebounceTimer = window.setTimeout(() => searchSymbols(value).catch(console.warn), delay);
			}
			async function searchSymbols(query) {
				const q = String(query || "").trim();
				if (!q) {
					closeSearchResults();
					return;
				}
				if (symbolSearchDebounceTimer) window.clearTimeout(symbolSearchDebounceTimer);
				symbolSearchDebounceTimer = null;
				const requestId = ++symbolSearchRequestId;
				const stillCurrent = () => requestId === symbolSearchRequestId && String(document.getElementById("symbolSearchInput")?.value || "").trim() === q;
				const exactCache = symbolSearchCache.get(q.toLocaleLowerCase());
				const cached = cachedSymbolSearch(q);
				if (exactCache && Date.now() - exactCache.at <= SYMBOL_SEARCH_CACHE_TTL_MS && cached.length) {
					setSearchResults(cached, q);
					return;
				}
				const localMatches = cached;
				if (localMatches.length) setSearchResults(localMatches, q);
				else setSearchResults([], "");
				const resultsEl = document.getElementById("searchResults");
				if (resultsEl && !localMatches.length) resultsEl.innerHTML = `<div class="search-empty">${escapeHtml(t("searching"))}</div>`;
				try {
					const result = await callTool("search_symbols", {
						query: q,
						limit: 8
					}, { timeoutMs: 5e3 });
					const structured = result?.structuredContent || result || {};
					if (result?.isError || !structured.ok) throw new Error(structured.message || structured.error || "search failed");
					if (!stillCurrent()) return;
					let results = mergeSearchResults(structured.results, q);
					if (!results.length) {
						const normalized = normalizeSymbolInput(q);
						if (normalized && normalized !== q.toUpperCase()) {
							const normalizedResult = await callTool("search_symbols", {
								query: normalized,
								limit: 8
							}, { timeoutMs: 5e3 });
							const normalizedData = normalizedResult?.structuredContent || normalizedResult || {};
							if (!stillCurrent()) return;
							if (!normalizedResult?.isError && normalizedData.ok) results = mergeSearchResults(normalizedData.results, q);
						}
					}
					cacheSymbolSearch(q, results);
					setSearchResults(results, q);
					if (!results.length && structured.message && resultsEl) resultsEl.innerHTML = `<div class="search-empty">${escapeHtml(structured.message)}</div>`;
				} catch (error) {
					if (!stillCurrent()) return;
					setSearchResults(localMatches, q);
					if (resultsEl) {
						const notice = `<div class="search-empty search-failure">${escapeHtml(t("searchUnavailable"))} <button class="btn" type="button" data-search-retry>${escapeHtml(t("retry"))}</button></div>`;
						resultsEl.innerHTML = localMatches.length ? resultsEl.innerHTML + notice : notice;
					}
				}
			}
			async function openSymbol(symbol, name, options = {}) {
				const identity = resolveSymbolIdentity(symbol, name);
				const requestedSymbol = identity.symbol || String(symbol || "").trim().toUpperCase();
				if (!requestedSymbol) return;
				if (isFtshareIntradayUnavailable(requestedSymbol, currentRangeKey)) {
					showFtshareIntradayUnavailable();
					syncTimeControls();
					return false;
				}
				const requestId = ++symbolOpenRequestId;
				const previousSymbol = String(currentSymbol || "").trim().toUpperCase();
				openingSymbol = true;
				closeSearchResults();
				setChartStatus(t("loading"));
				if (options.showLoading !== false) {
					showChartLoading(t("fetchingData"));
					showActivityNotice(t("fetchingData"));
				}
				try {
					const intraday = isIntradayRange();
					const candleRequest = candleFetchArgs(requestedSymbol);
					let fetched = options.refresh ? null : freshPrefetchedCandle(candleRequest);
					if (!fetched && !options.refresh) {
						const pending = pendingCandlePrefetch(candleRequest);
						if (pending) await pending;
						fetched = freshPrefetchedCandle(candleRequest);
					}
					const fetchedResult = fetched ? { structuredContent: fetched } : await callMarketTool("fetch_candles", candleRequest);
					fetched = fetchedResult?.structuredContent || fetchedResult || {};
					if (fetchedResult?.isError || !fetched.ok || !Array.isArray(fetched.rows)) throw Object.assign(new Error(fetched.message || fetched.error || "fetch failed"), {
						code: fetched.error_code || fetched.error || "",
						ftshare_key_configured: fetched.ftshare_key_configured
					});
					if (window.__DSH_KLINE_DISPOSED__ || requestId !== symbolOpenRequestId) return;
					const requestedSessions = Number(fetched.requested_sessions || fetched.requestedSessions || 0);
					const availableSessions = Number(fetched.available_sessions || fetched.availableSessions || 0);
					if (intraday && currentRangeKey === "5d" && requestedSessions > 1 && availableSessions < requestedSessions && !options.rangeFallbackFrom) {
						currentRangeKey = "1d";
						syncTimeControls();
						return await openSymbol(requestedSymbol, name, {
							...options,
							rangeFallbackFrom: "5D",
							showLoading: false
						});
					}
					sourceCandles = fetched.rows.slice();
					sourceCandleInterval = String(fetched.interval || (intraday ? "minute" : currentInterval) || "day");
					sourceCandleIntervalValue = Number.isInteger(fetched.interval_value) && fetched.interval_value >= 1 && fetched.interval_value <= 240 ? fetched.interval_value : null;
					currentAdjust = typeof fetched.adjust === "string" ? fetched.adjust : "";
					localChartDataMeta = {
						source: fetched.source || "unknown",
						source_url: fetched.source_url || fetched.sourceUrl || "",
						updated_at: fetched.updated_at || Math.floor(Date.now() / 1e3),
						status: fetched.status || "delayed",
						market_status: fetched.market_status || "",
						exchange_timezone: fetched.exchange_timezone || "Asia/Shanghai",
						range_fallback: options.rangeFallbackFrom || ""
					};
					currentSymbol = fetched.symbol || requestedSymbol;
					currentName = preferredSymbolName(identity.name, name, fetched.name, currentSymbol);
					applyMarketPalette(currentSymbol);
					const nextSymbol = String(currentSymbol || "").trim().toUpperCase();
					if (!previousSymbol || previousSymbol !== nextSymbol) {
						const remembered = workspaceTabForSymbol(nextSymbol);
						securityWorkspaceRequestId += 1;
						securityWorkspaceData = remembered?.workspace || null;
						securityWorkspaceLoading = Boolean(remembered?.workspaceLoading);
						securityIntelligenceRequestId += 1;
						securityIntelligenceData = remembered?.intelligence || null;
						securityIntelligenceLoading = Boolean(remembered?.intelligenceLoading);
						clearRangePick();
						lastMarks = [];
						lastLines = [];
						lastHorizontalLines = [];
						lastAgentTrendLines = [];
						lastAgentChannels = [];
						lastAgentRectangles = [];
						lastAgentFibonacci = [];
						lastAgentPolylines = [];
						lastAgentAnnotations = [];
						lastAgentSeriesLines = [];
						lastAgentPriceBands = [];
						lastAgentPriceSticks = [];
						lastAgentPricePatterns = [];
						lastAgentNineCounts = [];
					}
					await renderCurrentViewLocally({ fitToData: true });
					clearDataFetchError();
					if (requestId === symbolOpenRequestId && options.showLoading !== false) {
						finishChartLoading(t("dataReady"));
						finishActivityNotice(t("dataReady"));
					}
					if (!options.skipWorkspace) loadSecurityWorkspace(currentSymbol, currentName).catch(console.warn);
					if (activeSecurityTab === "sector") loadSecurityIntelligence(currentSymbol, currentName).catch(console.warn);
					return true;
				} catch (error) {
					if (window.__DSH_KLINE_DISPOSED__ || requestId !== symbolOpenRequestId) return;
					const preserve = Boolean(options.preserveOnFailure) && currentSymbol === requestedSymbol && currentCandles.length;
					showDataFetchError(error, {
						symbol: requestedSymbol,
						name: name || currentName || requestedSymbol,
						rangeKey: currentRangeKey,
						interval: currentInterval
					});
					if (preserve) {
						updateChartDataState({}, true);
						scheduleChartDataRetry();
						setChartStatus(t("retrying"));
					}
					if (options.showLoading !== false) {
						const detail = dataFetchFailureDetail(error);
						finishChartLoading(`${t("dataFailed")}：${detail}`, true);
						finishActivityNotice(`${t("dataFailed")}：${detail}`, true);
					}
					return false;
				} finally {
					if (requestId === symbolOpenRequestId) {
						openingSymbol = false;
						setChartStatus("");
					}
				}
			}
			async function handleToolResult(result) {
				const structured = result?.structuredContent || result || {};
				if (structured.drawing_guard || structured.view_source_guard) {
					showError("绘图准备结果尚未应用，不能通过普通图表入口绕过状态检查。");
					return;
				}
				if (result?.isError || structured.error) {
					showError(structured.message || structured.error || "tool error");
					setChartStatus("失败");
					return;
				}
				showError("");
				const workspace = structured.security_workspace || structured.securityWorkspace;
				if (workspace && typeof workspace === "object") {
					securityWorkspaceData = workspace;
					securityWorkspaceLoading = false;
					const workspaceTab = workspaceTabForSymbol(workspace.symbol || currentSymbol);
					if (workspaceTab) {
						workspaceTab.workspace = workspace;
						workspaceTab.workspaceLoading = false;
					}
					renderSecurityWorkspace();
					if (!Array.isArray(structured.chartCommands)) {
						reportSize();
						return;
					}
				}
				if (Array.isArray(structured.chartCommands)) {
					const incomingSymbol = String(structured.symbol || "").trim().toUpperCase();
					const existingTab = incomingSymbol ? workspaceTabs.find((tab) => tab.id === incomingSymbol) : null;
					if (!structured.local_render && structured.workspace_mode !== "launcher" && !existingTab) setSecurityTab("chart");
					if (!structured.local_render) {
						const sourceCommand = structured.chartCommands.find((command) => command.type === "SET_CANDLES" && Array.isArray(command.rows));
						if (sourceCommand?.rows?.length) {
							sourceCandles = sourceCommand.rows.slice();
							sourceCandleInterval = String(structured.interval || "");
							sourceCandleIntervalValue = Number.isInteger(structured.interval_value) && structured.interval_value >= 1 && structured.interval_value <= 240 ? structured.interval_value : null;
							currentAdjust = typeof structured.adjust === "string" ? structured.adjust : "";
							localChartDataMeta = structured.data_meta || structured.dataMeta || null;
						}
					}
					const previousSymbol = String(currentSymbol || "").trim().toUpperCase();
					currentSymbol = structured.symbol || currentSymbol;
					if (previousSymbol && previousSymbol !== String(currentSymbol || "").trim().toUpperCase()) clearRangePick();
					const identity = resolveSymbolIdentity(currentSymbol, structured.name);
					currentName = preferredSymbolName(structured.name, currentName, identity.name, currentSymbol);
					applyMarketPalette(currentSymbol);
					currentInterval = structured.interval || currentInterval;
					currentRangeKey = structured.range_key || currentRangeKey;
					updateChartDataState(structured.data_meta || structured.dataMeta || {
						source: "mcp",
						updated_at: Math.floor(Date.now() / 1e3)
					});
					syncTimeControls();
					const localIndicatorVersion = Number(structured.indicator_state_version);
					const maySyncLocalIndicators = !structured.local_render || !Number.isFinite(localIndicatorVersion) || localIndicatorVersion >= indicatorStateVersion;
					const mayApplyRemoteIndicatorStack = structured.local_render || structured.indicators_explicit === true;
					if (Array.isArray(structured.indicators) && maySyncLocalIndicators && mayApplyRemoteIndicatorStack) {
						const set = new Set(structured.indicators.map(String));
						maVisible = set.has("ma");
						emaVisible = set.has("ema");
						vwapVisible = set.has("vwap");
						volVisible = set.has("vol");
						macdVisible = set.has("macd");
						kdjVisible = set.has("kdj");
						bollVisible = set.has("boll");
						rsiVisible = set.has("rsi");
						atrVisible = set.has("atr");
						syncIndicatorConfigFromCommands(structured.chartCommands);
						syncToggleButtons();
					}
					let rows = currentCandles;
					for (const cmd of structured.chartCommands) if (cmd.type === "SET_CANDLES" && Array.isArray(cmd.rows)) rows = cmd.rows;
					rememberWorkspaceTab(structured);
					renderHeader(currentName, currentSymbol, rows);
					renderWatchlist();
					saveWorkspacePreferences();
					await applyChartCommands(structured);
					window.__DSH_KLINE_SAVE_VIEW__?.({
						...structured,
						local_render: false,
						indicators_explicit: false
					});
					window.__DSH_KLINE_REPORT_CONTEXT__?.();
					if (!structured.local_render && currentSymbol && !securityWorkspaceData && !securityWorkspaceLoading) loadSecurityWorkspace(currentSymbol, currentName).catch(console.warn);
					if (!structured.drawing_only && !structured.local_render && isIntradayRange() && sourceCandleInterval !== "minute" && currentSymbol && !openingSymbol) {
						applyIntradayPresentationDefaults();
						await openSymbol(currentSymbol, currentName);
						return;
					}
					if (!structured.drawing_only && !structured.local_render && !structured.range_key && sourceCandles.length >= 2) {
						if (!isIntradayRange() && sourceCandleInterval === "day" && !hasLocalRowsForRange(currentRangeKey) && currentSymbol && !openingSymbol) {
							await openSymbol(currentSymbol, currentName, { preserveOnFailure: true });
							return;
						}
						await renderCurrentViewLocally({ fitToData: true });
						return;
					}
					restoreComparisons();
					refreshComparisonIntervals().catch(console.warn);
					refreshPercentAxis();
					setChartStatus("");
					reportSize();
					return;
				}
				if (structured.return_pct !== void 0 && structured.bars !== void 0) {
					renderCards([]);
					renderTables([]);
					setRangeBannerVisible(false);
					renderRangeStatsCard(structured);
					setChartStatus("");
					reportSize();
					return;
				}
				if (Array.isArray(structured.metrics_computed)) {
					const cards = [];
					if (structured.max_drawdown) cards.push({
						id: "dd",
						title: "最大回撤",
						value: structured.max_drawdown.max_drawdown_pct,
						unit: "%"
					});
					if (structured.rsi?.last) cards.push({
						id: "rsi",
						title: "RSI",
						value: structured.rsi.last.value,
						unit: ""
					});
					if (structured.atr?.last) cards.push({
						id: "atr",
						title: "ATR%",
						value: structured.atr.atr_pct,
						unit: "%"
					});
					if (structured.ma_cross) cards.push({
						id: "cross",
						title: "交叉次数",
						value: (structured.ma_cross.crosses || []).length,
						unit: ""
					});
					renderCards(cards);
					revealAnalysisResults();
					setChartStatus("");
					reportSize();
				}
			}
			function setRangeBannerVisible(v) {
				document.getElementById("rangeBanner").style.display = v ? "flex" : "none";
			}
			function clearSelectionVisuals() {
				if (selectionOverlayId) {
					try {
						kchart && kchart.removeOverlay({ id: selectionOverlayId });
					} catch {}
					selectionOverlayId = null;
				}
				if (rangePickOverlayId) {
					try {
						kchart && kchart.removeOverlay({ id: rangePickOverlayId });
					} catch {}
					rangePickOverlayId = null;
				}
			}
			function clearRangePick() {
				rangePickStart = null;
				rangePickEnd = null;
				clearSelectionVisuals();
				clearSelectionContext();
				hideRangeStatsCard();
				setRangeBannerVisible(false);
			}
			function drawSelectionHighlight(candle) {
				if (selectionOverlayId) {
					try {
						kchart && kchart.removeOverlay({ id: selectionOverlayId });
					} catch {}
					selectionOverlayId = null;
				}
				if (!kchart || !candle) return;
				try {
					selectionOverlayId = kchart.createOverlay({
						name: "ftvCandleHighlight",
						groupId: "selection",
						paneId: "candle_pane",
						points: [{
							timestamp: Number(candle.time) * 1e3,
							value: Number(candle.close)
						}]
					});
				} catch (e) {
					console.warn("selection highlight", e);
				}
			}
			function drawRangeHighlight() {
				if (rangePickOverlayId) {
					try {
						kchart.removeOverlay({ id: rangePickOverlayId });
					} catch {}
					rangePickOverlayId = null;
				}
				if (!kchart || !rangePickStart || !rangePickEnd) return;
				try {
					rangePickOverlayId = kchart.createOverlay({
						name: "ftvRangeHighlight",
						groupId: "rangePick",
						paneId: "candle_pane",
						points: [{
							timestamp: rangePickStart.time * 1e3,
							value: rangePickStart.close
						}, {
							timestamp: rangePickEnd.time * 1e3,
							value: rangePickEnd.close
						}]
					});
				} catch (e) {
					console.warn(e);
				}
			}
			function onCandleBarClick(data) {
				if (!currentCandles.length) return;
				const kLineData = data?.data ?? data;
				const ts = Number(kLineData?.timestamp);
				if (!Number.isFinite(ts)) return;
				const candle = nearestCandle(Math.floor(ts / 1e3));
				if (!candle) return;
				if (patternState.picking) {
					patternPickPoint(candle);
					return;
				}
				if (workbenchState.picking) {
					workbenchPoint(candle);
					return;
				}
				if (drawingMode) {
					finishDrawing(candle);
					return;
				}
				const point = {
					time: Number(candle.time),
					close: Number(candle.close),
					candle
				};
				if (!rangePickStart || rangePickStart && rangePickEnd) {
					rangePickStart = point;
					rangePickEnd = null;
					clearSelectionVisuals();
					drawSelectionHighlight(candle);
					publishSelection(candleSelection(candle));
					drawRangeHighlight();
					setChartStatus(`${rt("start")} ${fmtDate(point.time)}${rt("pickNext")}`);
					setTimeout(() => setChartStatus(""), 1500);
				} else {
					if (point.time < rangePickStart.time) {
						rangePickEnd = rangePickStart;
						rangePickStart = point;
					} else if (point.time === rangePickStart.time) return;
					else rangePickEnd = point;
					clearSelectionVisuals();
					drawRangeHighlight();
					publishSelection(rangeSelection(rangePickStart.candle, rangePickEnd.candle));
				}
			}
			let keyLevelsRequestVersion = 0;
			let keyLevelPlanExpanded = false;
			let keyLevelPlanLoading = false;
			let keyLevelPlanSymbol = "";
			let keyLevelPlanAnalyzedRows = null;
			let keyLevelPlanCurrentSignature = "";
			let keyLevelPlanAnalyzedSignature = "";
			let keyLevelPlanRequestedSignature = "";
			function keyLevelDataSignature(rows) {
				if (!currentSymbol || !Array.isArray(rows) || !rows.length) return "";
				return JSON.stringify([currentClearScope(), rows.map((row) => [
					row.time,
					row.open,
					row.high,
					row.low,
					row.close
				])]);
			}
			async function analyzeKeyLevels() {
				if (!currentSymbol || currentCandles.length < 5) {
					setChartStatus(t("keyLevelsInsufficient"));
					return;
				}
				const version = ++keyLevelsRequestVersion;
				const rows = currentCandles;
				const symbol = currentSymbol;
				const interval = currentInterval;
				const range = currentRangeKey;
				const adjust = currentAdjust;
				if (!keyLevelPlanCurrentSignature) keyLevelPlanCurrentSignature = keyLevelDataSignature(rows);
				const signature = keyLevelDataSignature(rows);
				keyLevelPlanRequestedSignature = signature;
				const isCurrent = () => !window.__DSH_KLINE_DISPOSED__ && version === keyLevelsRequestVersion && rows === currentCandles && symbol === currentSymbol && interval === currentInterval && range === currentRangeKey && adjust === currentAdjust && signature === keyLevelPlanCurrentSignature;
				keyLevelPlanLoading = true;
				renderKeyLevelPlan();
				setChartStatus(t("keyLevelsLoading"));
				showActivityNotice(t("keyLevelsLoading"));
				try {
					const result = await callMarketTool("analyze_key_levels", {
						symbol,
						rows
					}, 1);
					if (!isCurrent()) return;
					syncAutoLevelsFromPayload(result);
					currentClearScope();
					keyLevelPlanAnalyzedSignature = signature;
					if ((result.structuredContent || result).status === "no_levels") {
						const message = t("keyLevelsEmpty");
						setChartStatus(message);
						finishActivityNotice(message);
					} else {
						setChartStatus("");
						dismissActivityNotice();
					}
				} catch (error) {
					if (!isCurrent()) return;
					console.warn("key-level analysis", error);
					setChartStatus(t("keyLevelsLocalFailed"));
					finishActivityNotice(t("keyLevelsLocalFailed"), true);
				} finally {
					if (!window.__DSH_KLINE_DISPOSED__ && !isCurrent()) {
						if (document.getElementById("activityNoticeText")?.textContent === t("keyLevelsLoading")) finishActivityNotice(t("keyLevelsCancelled"));
						if (document.getElementById("chartStatus")?.textContent === t("keyLevelsLoading")) setChartStatus(t("keyLevelsCancelled"));
					}
					if (version === keyLevelsRequestVersion) {
						keyLevelPlanLoading = false;
						renderKeyLevelPlan();
					}
				}
			}
			async function submitRangeAnalyze() {
				if (!rangePickStart || !rangePickEnd || !currentCandles.length) return;
				setChartStatus(rt("calculating"));
				try {
					await handleToolResult(await callTool("calc_range", {
						rows: currentCandles,
						start_time: rangePickStart.time,
						end_time: rangePickEnd.time
					}));
					setChartStatus("");
				} catch (e) {
					showError(`${rt("failed")}：${String(e)}`);
					setChartStatus("失败");
				}
			}
			async function redrawWithIndicators() {
				if (!sourceCandles.length && !currentCandles.length) return;
				if (redrawing) {
					indicatorRedrawPending = true;
					return;
				}
				redrawing = true;
				setChartStatus(rt("updating"));
				try {
					do {
						indicatorRedrawPending = false;
						const renderVersion = indicatorStateVersion;
						await renderCurrentViewLocally();
						await new Promise((resolve) => window.requestAnimationFrame(resolve));
						if (renderVersion !== indicatorStateVersion) indicatorRedrawPending = true;
					} while (indicatorRedrawPending);
				} catch (e) {
					console.warn("redraw", e);
					showError(`${rt("redrawFailed")}：${String(e)}`);
				} finally {
					redrawing = false;
					setChartStatus("");
				}
			}
			function wireToggle(btnId, getter, setter) {
				const button = document.getElementById(btnId);
				if (!button) return;
				button.onclick = () => {
					const name = btnId.replace(/Btn$/, "");
					indicatorStateVersion += 1;
					setter(!getter());
					saveWorkspacePreferences();
					syncToggleButtons();
					recalcChartHeight();
					redrawWithIndicators().then(() => {
						if (getter()) focusIndicatorPane(name);
					}).catch(console.warn);
				};
			}
			mountSettingsRail();
			const toolbarPanelHost = document.querySelector(".toolbar");
			const drawingPanel = document.getElementById("drawingWorkbench");
			for (const id of [
				"indicatorPopover",
				"levelPopover",
				"alertPopover",
				"comparePopover"
			]) toolbarPanelHost.insertBefore(document.getElementById(id), drawingPanel);
			function makeOverflowRow(rowId, menuId, items) {
				const row = document.getElementById(rowId), menu = document.getElementById(menuId);
				const button = menu.querySelector("button"), panel = menu.querySelector(".overflow-panel");
				const records = items.map((item) => {
					const marker = document.createComment(`overflow:${item.id}`);
					item.parentNode.insertBefore(marker, item);
					return {
						item,
						marker
					};
				});
				button.addEventListener("click", (event) => {
					event.stopPropagation();
					const open = !menu.classList.contains("open");
					document.querySelectorAll(".overflow-menu.open").forEach((other) => {
						other.classList.remove("open");
						other.querySelector("button")?.setAttribute("aria-expanded", "false");
					});
					menu.classList.toggle("open", open);
					button.setAttribute("aria-expanded", String(open));
				});
				panel.addEventListener("click", () => {
					menu.classList.remove("open");
					button.setAttribute("aria-expanded", "false");
				});
				return () => {
					if (!row.getClientRects().length) return;
					records.forEach(({ item, marker }) => marker.after(item));
					menu.hidden = true;
					menu.classList.remove("open");
					button.setAttribute("aria-expanded", "false");
					if (row.scrollWidth <= row.clientWidth + 1) return;
					menu.hidden = false;
					const movable = records.filter(({ item }) => item.getClientRects().length && !item.classList.contains("active")).reverse();
					for (const { item } of movable) {
						panel.appendChild(item);
						if (row.scrollWidth <= row.clientWidth + 1) break;
					}
					records.forEach(({ item }) => {
						if (item.parentNode === panel) panel.appendChild(item);
					});
				};
			}
			const overflowLayouts = [
				makeOverflowRow("timebar", "timebarOverflow", [...document.querySelectorAll("#rangeControls > .btn"), ...document.querySelectorAll("#intervalControls > .btn")]),
				makeOverflowRow("toolbarActions", "toolbarOverflow", [
					document.querySelector(".indicator-menu-wrap"),
					document.getElementById("drawingWorkbenchToggle"),
					document.querySelector(".level-menu-wrap"),
					document.querySelector(".alert-menu-wrap"),
					document.querySelector(".compare-menu-wrap")
				]),
				makeOverflowRow("workbenchToolRow", "workbenchOverflow", [
					document.getElementById("workbenchPick"),
					document.getElementById("patternManual"),
					document.getElementById("workbenchMoreButton"),
					document.getElementById("patternMoreButton"),
					document.getElementById("workbenchMultiBtn"),
					document.getElementById("clearBtn")
				])
			];
			let overflowLayoutQueued = false;
			function queueOverflowLayout() {
				if (overflowLayoutQueued) return;
				overflowLayoutQueued = true;
				requestAnimationFrame(() => {
					overflowLayoutQueued = false;
					overflowLayouts.forEach((layout) => layout());
				});
			}
			if (window.ResizeObserver) {
				const observer = new ResizeObserver(queueOverflowLayout);
				for (const id of [
					"timebar",
					"toolbarActions",
					"workbenchToolRow"
				]) observer.observe(document.getElementById(id));
			}
			new MutationObserver(queueOverflowLayout).observe(document.getElementById("workbenchTypeField"), {
				attributes: true,
				attributeFilter: ["hidden"]
			});
			new MutationObserver(queueOverflowLayout).observe(document.getElementById("drawingWorkbench"), {
				attributes: true,
				attributeFilter: ["class"]
			});
			for (const id of [
				"workbenchCandidateBtn",
				"workbenchPick",
				"patternManual",
				"workbenchIndicatorTitle"
			]) new MutationObserver(queueOverflowLayout).observe(document.getElementById(id), {
				attributes: true,
				attributeFilter: ["hidden"]
			});
			document.addEventListener("pointerdown", (event) => {
				for (const menu of document.querySelectorAll(".overflow-menu.open")) if (!menu.contains(event.target)) {
					menu.classList.remove("open");
					menu.querySelector("button")?.setAttribute("aria-expanded", "false");
				}
			});
			document.addEventListener("keydown", (event) => {
				if (event.key === "Escape") document.querySelectorAll(".overflow-menu.open").forEach((menu) => {
					menu.classList.remove("open");
					menu.querySelector("button")?.setAttribute("aria-expanded", "false");
				});
			});
			queueOverflowLayout();
			for (const [panelId, toggleId] of [
				["indicatorPopover", "indicatorMenuBtn"],
				["levelPopover", "levelMenuBtn"],
				["alertPopover", "alertMenuBtn"],
				["comparePopover", "compareMenuBtn"],
				["drawingWorkbench", "drawingWorkbenchToggle"]
			]) {
				const panel = document.getElementById(panelId);
				const button = document.createElement("button");
				button.type = "button";
				button.className = "inline-panel-collapse";
				button.textContent = "⌃";
				button.title = viewLanguage === "zh" ? "收起" : "Collapse";
				button.setAttribute("aria-label", button.title);
				button.addEventListener("click", (event) => {
					event.stopPropagation();
					if (panelId === "drawingWorkbench") closeDrawingWorkbench();
					else if (panelId === "levelPopover") toggleLevelPopover();
					else {
						panel.classList.remove("open");
						document.getElementById(toggleId)?.setAttribute("aria-expanded", "false");
					}
					document.getElementById(toggleId)?.focus();
				});
				panel.appendChild(button);
			}
			const chartWrapForPaneControls = document.querySelector(".chart-wrap");
			chartWrapForPaneControls.addEventListener("pointermove", (event) => {
				if (event.pointerType === "touch" || event.target instanceof Element && event.target.closest("#paneHoverControls")) return;
				if (workbenchState.picking || patternState.picking) {
					hoveredIndicatorPane = null;
					positionPaneHoverControls();
					return;
				}
				const rects = renderedIndicatorPaneRects();
				const pane = visibleIndicatorPanes().find((name) => {
					const rect = rects.get(name);
					return rect && event.clientY >= rect.top && event.clientY < rect.bottom;
				});
				if (pane !== hoveredIndicatorPane) {
					hoveredIndicatorPane = pane || null;
					positionPaneHoverControls();
				}
			});
			chartWrapForPaneControls.addEventListener("pointerleave", () => {
				hoveredIndicatorPane = null;
				positionPaneHoverControls();
			});
			document.getElementById("paneHoverControls").addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("[data-pane-action]") : null;
				if (!button) return;
				event.preventDefault();
				event.stopPropagation();
				updateIndicatorPane(button.dataset.paneAction);
			});
			document.getElementById("clearBtn").addEventListener("click", () => {
				const open = !document.getElementById("clearPopover").classList.contains("open");
				closeClearPopover();
				if (open) showClearConfirmation();
			});
			document.getElementById("cancelClearBtn").addEventListener("click", closeClearPopover);
			document.getElementById("confirmClearBtn").addEventListener("click", () => {
				clearCurrentChartAnnotations();
			});
			document.addEventListener("click", (event) => {
				if (!event.target.closest?.("#clearBtn, #clearPopover")) closeClearPopover();
			});
			document.addEventListener("keydown", (event) => {
				if (event.key === "Escape") closeClearPopover();
			});
			document.getElementById("volumeUnitBtn").addEventListener("click", () => {
				toggleVolumeUnit().catch(console.warn);
			});
			document.getElementById("themeToggle").addEventListener("change", (event) => {
				setTheme(event.currentTarget.value).catch(console.warn);
			});
			document.getElementById("colorModeToggle")?.addEventListener("change", (event) => {
				setColorMode(event.currentTarget.value);
			});
			document.getElementById("languageToggle").addEventListener("change", (event) => {
				setLanguage(event.currentTarget.value).catch(console.warn);
			});
			document.getElementById("exportLocalDataBtn")?.addEventListener("click", exportLocalData);
			document.getElementById("importLocalDataBtn")?.addEventListener("click", () => document.getElementById("importLocalDataInput")?.click());
			document.getElementById("importLocalDataInput")?.addEventListener("change", (event) => {
				const file = event.currentTarget.files?.[0];
				if (file) importLocalData(file).catch(console.warn);
				event.currentTarget.value = "";
			});
			document.getElementById("symbolSearchForm").addEventListener("submit", (event) => {
				event.preventDefault();
				if (symbolSearchComposing || Date.now() - symbolSearchCompositionEndedAt < 150) return;
				submitSearchSelection().catch(console.warn);
			});
			const symbolSearchInput = document.getElementById("symbolSearchInput");
			document.getElementById("symbolSearchClear").addEventListener("click", () => {
				symbolSearchInput.value = "";
				closeSearchResults();
				symbolSearchInput.focus();
			});
			symbolSearchInput.addEventListener("compositionstart", () => {
				symbolSearchComposing = true;
				if (symbolSearchDebounceTimer) window.clearTimeout(symbolSearchDebounceTimer);
				symbolSearchDebounceTimer = null;
				symbolSearchRequestId += 1;
				document.getElementById("searchResults")?.classList.remove("open");
			});
			symbolSearchInput.addEventListener("compositionend", () => {
				symbolSearchComposing = false;
				symbolSearchCompositionEndedAt = Date.now();
				scheduleSymbolSearch();
			});
			symbolSearchInput.addEventListener("input", (event) => {
				if (!symbolSearchComposing && !event.isComposing && event.inputType !== "insertCompositionText") scheduleSymbolSearch();
			});
			symbolSearchInput.addEventListener("keydown", (event) => {
				if (symbolSearchComposing || event.isComposing || event.keyCode === 229) return;
				if (event.key === "Enter" && Date.now() - symbolSearchCompositionEndedAt < 150) {
					event.preventDefault();
					return;
				}
				if (event.key === "ArrowDown") {
					event.preventDefault();
					moveSearchSelection(1);
				} else if (event.key === "ArrowUp") {
					event.preventDefault();
					moveSearchSelection(-1);
				} else if (event.key === "Enter") {
					event.preventDefault();
					submitSearchSelection().catch(console.warn);
				} else if (event.key === "Escape") {
					event.preventDefault();
					closeSearchResults();
				}
			});
			document.getElementById("watchlistRailToggle").addEventListener("click", () => setWatchlistRail(!watchlistRailOpen));
			document.getElementById("watchlistRailCloseBtn").addEventListener("click", () => setWatchlistRail(false));
			document.getElementById("watchlistSortSelect").addEventListener("change", (event) => {
				watchlistSort = event.currentTarget?.value || "manual";
				saveWatchlist();
				renderWatchlist();
			});
			document.getElementById("watchlistBatchOpenBtn").addEventListener("click", () => openSelectedWatchlistSymbols().catch(console.warn));
			document.getElementById("watchlistBatchAllBtn")?.addEventListener("click", () => selectAllWatchlistSymbols());
			document.getElementById("watchlistBatchDeleteBtn")?.addEventListener("click", () => {
				const removed = removeSelectedWatchlistSymbols();
				if (removed) setChartStatus(t("batchRemoved").replace("{count}", String(removed)));
				window.setTimeout(() => setChartStatus(""), 1200);
			});
			document.getElementById("watchlistBatchMoveSelect")?.addEventListener("change", (event) => {
				const select = event.target instanceof HTMLSelectElement ? event.target : null;
				if (!select?.value) return;
				const moved = moveSelectedWatchlistSymbols(select.value);
				select.value = "";
				if (moved) setChartStatus(t("batchMoved").replace("{count}", String(moved)));
				window.setTimeout(() => setChartStatus(""), 1200);
			});
			document.getElementById("keyLevelPlanCards")?.addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("[data-key-plan-save]") : null;
				if (button) saveKeyPlanLevel(button);
			});
			document.getElementById("settingsBtn").addEventListener("click", (event) => {
				event.stopPropagation();
				setSettingsOpen(!document.getElementById("settingsPopover").classList.contains("open"));
			});
			document.getElementById("settingsCloseBtn").addEventListener("click", () => {
				setSettingsOpen(false);
				document.getElementById("settingsBtn")?.focus();
			});
			document.querySelectorAll("[data-settings-section]").forEach((button) => {
				button.addEventListener("click", () => showSettingsSection(button.dataset.settingsSection || ""));
			});
			document.getElementById("ftshareManageBtn").addEventListener("click", () => showSettingsSection("ftshare"));
			document.getElementById("ftshareConfigureBtn").addEventListener("click", () => configureFtshareFromSettings().catch(console.warn));
			document.getElementById("ftshareTestBtn").addEventListener("click", async () => {
				const button = document.getElementById("ftshareTestBtn");
				button.disabled = true;
				setFtshareTestStatus(t("ftshareConfigTesting"));
				try {
					const result = await callTool("test_ftshare_connection", {});
					const data = result?.structuredContent || result || {};
					setFtshareTestStatus(ftshareResultMessage(data), data.ok ? "success" : "error", data);
					await refreshDataSourceStatus();
				} catch (error) {
					setFtshareTestStatus(ftshareConfigErrorMessage(error), "error");
				} finally {
					button.disabled = false;
				}
			});
			document.getElementById("ftshareClearBtn").addEventListener("click", () => clearFtshareFromSettings().catch(console.warn));
			document.getElementById("ftshareApiKeyInput").addEventListener("keydown", (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					configureFtshareFromSettings().catch(console.warn);
				}
			});
			document.getElementById("welcomeCloseBtn").addEventListener("click", closeWelcome);
			document.getElementById("welcomeLaterBtn").addEventListener("click", closeWelcome);
			document.getElementById("welcomeConfigureBtn").addEventListener("click", openSettingsFromWelcome);
			document.getElementById("welcomeDialog").addEventListener("click", (event) => {
				if (event.target === event.currentTarget) closeWelcome();
			});
			document.getElementById("alertMenuBtn").addEventListener("click", (event) => {
				event.stopPropagation();
				const popover = document.getElementById("alertPopover");
				const open = !popover.classList.contains("open");
				if (open) closeDrawingWorkbench();
				popover.classList.toggle("open", open);
				event.currentTarget.setAttribute("aria-expanded", String(open));
				if (open) document.getElementById("alertPriceInput")?.focus();
			});
			document.getElementById("addAlertBtn").addEventListener("click", addPriceAlert);
			document.getElementById("alertPriceInput").addEventListener("keydown", (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					addPriceAlert();
				}
			});
			document.getElementById("alertList").addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("[data-remove-alert-id]") : null;
				if (button) removePriceAlert(button.getAttribute("data-remove-alert-id"));
			});
			document.getElementById("compareMenuBtn").addEventListener("click", (event) => {
				event.stopPropagation();
				const popover = document.getElementById("comparePopover");
				const open = !popover.classList.contains("open");
				if (open) closeDrawingWorkbench();
				popover.classList.toggle("open", open);
				event.currentTarget.setAttribute("aria-expanded", String(open));
				if (!open) closeCompareSearchResults();
				if (open) {
					renderComparisons();
					document.getElementById("compareSymbolInput")?.focus();
				}
			});
			document.getElementById("addCompareBtn").addEventListener("click", () => addComparison(document.getElementById("compareSymbolInput")?.value).catch(console.warn));
			const compareSymbolInput = document.getElementById("compareSymbolInput");
			compareSymbolInput.addEventListener("compositionstart", () => {
				compareSearchComposing = true;
				closeCompareSearchResults();
			});
			compareSymbolInput.addEventListener("compositionend", () => {
				compareSearchComposing = false;
				scheduleComparisonSearch();
			});
			compareSymbolInput.addEventListener("input", (event) => {
				if (!compareSearchComposing && !event.isComposing && event.inputType !== "insertCompositionText") scheduleComparisonSearch();
			});
			compareSymbolInput.addEventListener("keydown", (event) => {
				if (compareSearchComposing || event.isComposing || event.keyCode === 229) return;
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					event.preventDefault();
					moveCompareSearchSelection(event.key === "ArrowDown" ? 1 : -1);
				} else if (event.key === "Escape") {
					event.preventDefault();
					closeCompareSearchResults();
				} else if (event.key === "Enter") {
					event.preventDefault();
					const selected = document.getElementById("compareSearchResults")?.classList.contains("open") ? compareSearchResults[compareSearchActiveIndex] : null;
					addComparison(selected?.symbol || event.currentTarget.value, selected?.name || "").catch(console.warn);
				}
			});
			document.getElementById("compareSearchResults").addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("[data-compare-search-index]") : null;
				if (!button) return;
				const selected = compareSearchResults[Number(button.dataset.compareSearchIndex)];
				if (selected) addComparison(selected.symbol, selected.name).catch(console.warn);
			});
			document.querySelectorAll("[data-compare-symbol]").forEach((button) => button.addEventListener("click", () => addComparison(button.dataset.compareSymbol, button.dataset.compareName).catch(console.warn)));
			document.getElementById("compareList").addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("[data-remove-compare-symbol]") : null;
				if (button) removeComparison(button.getAttribute("data-remove-compare-symbol"));
			});
			document.getElementById("comparisonLegend").addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("button") : null;
				if (!button) return;
				if (button.hasAttribute("data-remove-compare-symbol")) removeComparison(button.getAttribute("data-remove-compare-symbol"));
				else if (button.hasAttribute("data-toggle-compare-symbol")) toggleComparison(button.getAttribute("data-toggle-compare-symbol"));
			});
			document.getElementById("marketTickerMeta").addEventListener("click", (event) => {
				if (event.target instanceof Element ? event.target.closest("#refreshMarketDataBtn") : null) refreshMarketData().catch(console.warn);
			});
			for (const panelId of ["newsWorkspacePanel", "companyWorkspacePanel"]) document.getElementById(panelId).addEventListener("click", (event) => {
				if (event.target instanceof Element && event.target.closest("[data-workspace-retry]")) retrySecurityWorkspace().catch(console.warn);
			});
			document.getElementById("errorBox").addEventListener("click", (event) => {
				if (event.target instanceof Element && event.target.closest("#configureDataSourceBtn")) {
					setSettingsOpen(true);
					showSettingsSection("ftshare");
					return;
				}
				if (event.target instanceof Element ? event.target.closest("#retryDataFetchBtn") : null) retryLastDataFetch().catch(console.warn);
			});
			document.getElementById("drawingList").addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("[data-remove-drawing-id]") : null;
				if (button) removeUserDrawing(button.getAttribute("data-remove-drawing-id"));
			});
			function closeDrawingWorkbench() {
				document.getElementById("drawingWorkbench").classList.remove("open");
				document.getElementById("drawingWorkbenchToggle").setAttribute("aria-expanded", "false");
				closeClearPopover();
				workbenchState.picking = false;
				patternState.picking = false;
				setDrawingCaptureActive(false);
			}
			document.getElementById("workbenchClose").addEventListener("click", closeDrawingWorkbench);
			document.getElementById("drawingWorkbenchToggle").addEventListener("click", () => {
				const panel = document.getElementById("drawingWorkbench"), fromIndicator = workbenchState.mode === "indicator";
				if (fromIndicator) {
					const selected = document.getElementById("workbenchType").value;
					if (selected === "nine_count") {
						openAutomaticDrawing("nine");
						if (!automaticNine.enabled) automaticNineSetEnabled(true);
					} else if (selected.startsWith("pattern_")) {
						openAutomaticDrawing("price");
						patternAnalyze();
					} else openStandardDrawing();
				}
				const open = fromIndicator || !panel.classList.contains("open");
				panel.classList.toggle("open", open);
				document.getElementById("drawingWorkbenchToggle").setAttribute("aria-expanded", String(open));
				if (open) {
					drawingMode = "";
					drawingDraft = null;
					setDrawingCaptureActive(workbenchState.picking);
					renderDrawingWorkbench();
					syncWorkbenchPickUi();
				} else closeDrawingWorkbench();
			});
			function openStandardDrawing() {
				const fromIndicator = workbenchState.mode === "indicator";
				workbenchState.mode = "drawing";
				document.getElementById("drawingWorkbench").classList.remove("patterns-mode");
				document.getElementById("patternWorkbench").hidden = true;
				document.getElementById("workbenchTypeField").hidden = false;
				document.getElementById("workbenchIndicatorTitle").hidden = true;
				if (fromIndicator) setWorkbenchType(workbenchType());
			}
			function openAutomaticDrawing(mode) {
				workbenchState.mode = "patterns";
				document.getElementById("drawingWorkbench").classList.add("open", "patterns-mode");
				document.getElementById("drawingWorkbenchToggle").setAttribute("aria-expanded", "true");
				document.getElementById("workbenchTypeField").hidden = false;
				document.getElementById("workbenchIndicatorTitle").hidden = true;
				document.getElementById("patternWorkbench").hidden = false;
				workbenchState.picking = false;
				setDrawingCaptureActive(false);
				workbenchInvalidate(false);
				patternSetMode(mode);
			}
			document.getElementById("patternAnalyze").addEventListener("click", () => {
				patternAnalyze();
			});
			for (const [buttonId, panelId] of [
				["patternMoreButton", "patternOptionsPanel"],
				["workbenchMoreButton", "workbenchAdvanced"],
				["indicatorSettingsBtn", "indicatorSettingsPanel"],
				["manualLevelToggleBtn", "manualLevelDetails"]
			]) document.getElementById(buttonId).addEventListener("click", () => {
				const button = document.getElementById(buttonId), panel = document.getElementById(panelId);
				panel.hidden = !panel.hidden;
				button.setAttribute("aria-expanded", String(!panel.hidden));
			});
			document.getElementById("patternManual").addEventListener("click", () => {
				const kind = workbenchType().replace(/^pattern_/, "");
				if (![
					"double_top",
					"double_bottom",
					"head_shoulders_top",
					"head_shoulders_bottom"
				].includes(kind)) return;
				try {
					patternClearPreview(true);
					patternState.manualBinding = JSON.stringify(workbenchCurrentBinding());
					patternState.manualTimes = [];
					patternState.picking = true;
					setDrawingCaptureActive(true);
					patternMessage(`请从左到右点选 ${kind.startsWith("head_shoulders") ? 5 : 3} 根 K 线；价格由规则引擎读取，不使用手填坐标。`);
				} catch (error) {
					patternMessage(String(error?.message || error));
				}
			});
			let patternStyleTimer = null;
			for (const id of ["patternName", "patternColor"]) document.getElementById(id).addEventListener("input", () => {
				window.clearTimeout(patternStyleTimer);
				patternStyleTimer = window.setTimeout(() => {
					if (patternState.selectedId && !patternState.busy) patternApply("update");
				}, 550);
			});
			document.getElementById("patternBars").addEventListener("input", () => {
				if (patternState.mode === "nine") {
					const bars = Number(document.getElementById("patternBars").value);
					if (Number.isInteger(bars) && bars >= 30 && bars <= 240) {
						automaticNine.displayBars = bars;
						automaticNine.key = null;
						automaticNineTick(true);
					}
				} else {
					patternClearPreview(true);
					patternRenderResults();
					patternAnalyze();
				}
			});
			document.querySelectorAll("[data-workbench-indicator]").forEach((button) => button.addEventListener("click", () => {
				workbenchState.mode = "indicator";
				document.getElementById("drawingWorkbench").classList.remove("patterns-mode");
				document.getElementById("patternWorkbench").hidden = true;
				document.getElementById("workbenchTypeField").hidden = true;
				const title = document.getElementById("workbenchIndicatorTitle");
				title.hidden = false;
				title.textContent = `${button.dataset.workbenchIndicator.toUpperCase()} 独立对象`;
				setWorkbenchType(button.dataset.workbenchIndicator);
				document.getElementById("drawingWorkbench").classList.add("open");
				document.getElementById("drawingWorkbenchToggle").setAttribute("aria-expanded", "false");
				document.getElementById("indicatorPopover").classList.remove("open");
				document.getElementById("indicatorMenuBtn").setAttribute("aria-expanded", "false");
				renderDrawingWorkbench();
				scheduleWorkbenchEdit();
			}));
			document.getElementById("workbenchType").addEventListener("change", (event) => {
				const type = event.currentTarget.value;
				if (type === "nine_count") {
					openAutomaticDrawing("nine");
					if (!automaticNine.enabled) automaticNineSetEnabled(true);
					else automaticNineTick(true);
				} else if (type.startsWith("pattern_")) {
					openAutomaticDrawing("price");
					patternAnalyze();
				} else {
					openStandardDrawing();
					setWorkbenchType(type);
					findWorkbenchCandidates();
				}
			});
			for (const id of [
				"workbenchName",
				"workbenchColor",
				"workbenchPeriod",
				"workbenchDeviation",
				"workbenchPrice",
				"workbenchRatios",
				"workbenchMidline",
				"workbenchFill"
			]) document.getElementById(id).addEventListener("input", () => {
				if (id === "workbenchPrice" && workbenchState.candidate) clearWorkbenchCandidate();
				workbenchInvalidate(false);
				syncWorkbenchPickUi();
				scheduleWorkbenchEdit();
			});
			document.getElementById("workbenchPick").addEventListener("click", beginWorkbenchPick);
			document.getElementById("workbenchCandidateBtn").addEventListener("click", () => {
				findWorkbenchCandidates();
			});
			setWorkbenchType("horizontal");
			window.setInterval(() => {
				if (!window.__DSH_KLINE_DISPOSED__ && automaticNine.enabled) automaticNineTick();
			}, 1500);
			document.getElementById("contextAddWatchBtn").addEventListener("click", () => {
				if (currentSymbol) toggleWatchlist(currentSymbol, currentName);
				hideChartContextMenu();
			});
			document.getElementById("watchCurrentBtn")?.addEventListener("click", () => {
				if (currentSymbol) toggleWatchlist(currentSymbol, currentName);
			});
			for (const suffix of ["Rail"]) {
				document.getElementById(`watchlist${suffix}GroupSelect`).addEventListener("change", (event) => setActiveWatchlistGroup(event.currentTarget?.value));
				document.getElementById(`watchlist${suffix}GroupAddBtn`).addEventListener("click", (event) => {
					event.stopPropagation();
					addWatchlistGroup();
				});
				document.getElementById(`watchlist${suffix}GroupDeleteBtn`).addEventListener("click", (event) => {
					event.stopPropagation();
					deleteActiveWatchlistGroup();
				});
				document.getElementById(`watchlist${suffix}GroupRenameBtn`)?.addEventListener("click", (event) => {
					event.stopPropagation();
					renameActiveWatchlistGroup();
				});
			}
			document.getElementById("groupDialogCancel").addEventListener("click", closeWatchlistGroupDialog);
			document.getElementById("watchlistImportBtn")?.addEventListener("click", (event) => {
				event.stopPropagation();
				openWatchlistImportDialog();
			});
			document.getElementById("importDialogCancel")?.addEventListener("click", closeWatchlistImportDialog);
			document.getElementById("importDialog")?.addEventListener("click", (event) => {
				if (event.target === event.currentTarget) closeWatchlistImportDialog();
			});
			document.getElementById("importDialogInput")?.addEventListener("input", () => {
				renderWatchlistImportPreview(planWatchlistImport(document.getElementById("importDialogInput")?.value));
			});
			document.getElementById("importDialogForm")?.addEventListener("submit", (event) => {
				event.preventDefault();
				submitWatchlistImport();
			});
			document.getElementById("groupDialogForm").addEventListener("submit", (event) => {
				event.preventDefault();
				submitWatchlistGroupDialog();
			});
			document.getElementById("groupDialog").addEventListener("pointerdown", (event) => {
				if (event.target === event.currentTarget) closeWatchlistGroupDialog();
			});
			document.getElementById("watchlistRailItems").addEventListener("click", (event) => handleWatchlistItemsClick(event));
			document.getElementById("watchlistRailItems").addEventListener("change", (event) => handleWatchlistItemsClick(event));
			(function bindWatchlistDragAndDrop() {
				const host = document.getElementById("watchlistRailItems");
				if (!host) return;
				let draggingSymbol = null;
				const clearMarks = () => host.querySelectorAll(".dragging, .drop-target").forEach((node) => node.classList.remove("dragging", "drop-target"));
				host.addEventListener("dragstart", (event) => {
					const row = event.target instanceof Element ? event.target.closest("[data-watch-drag-symbol]") : null;
					if (!row) return;
					draggingSymbol = row.getAttribute("data-watch-drag-symbol");
					row.classList.add("dragging");
					try {
						event.dataTransfer?.setData("text/plain", draggingSymbol || "");
					} catch {}
					if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
				});
				host.addEventListener("dragover", (event) => {
					if (!draggingSymbol) return;
					event.preventDefault();
					if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
					const row = event.target instanceof Element ? event.target.closest("[data-watch-open-symbol]") : null;
					host.querySelectorAll(".drop-target").forEach((node) => node.classList.remove("drop-target"));
					if (row) row.classList.add("drop-target");
				});
				host.addEventListener("drop", (event) => {
					if (!draggingSymbol) return;
					event.preventDefault();
					const group = activeWatchlistGroup();
					const beforeSymbol = (event.target instanceof Element ? event.target.closest("[data-watch-open-symbol]") : null)?.getAttribute("data-watch-open-symbol") || null;
					if (group && draggingSymbol !== beforeSymbol) moveWatchlistItem(draggingSymbol, group.id, group.id, beforeSymbol);
					draggingSymbol = null;
					clearMarks();
				});
				host.addEventListener("dragend", () => {
					draggingSymbol = null;
					clearMarks();
				});
			})();
			document.getElementById("marketTickerTrack").addEventListener("click", (event) => {
				const item = event.target instanceof Element ? event.target.closest("[data-ticker-symbol]") : null;
				if (!item) return;
				const symbol = item.getAttribute("data-ticker-symbol");
				const name = item.getAttribute("data-ticker-name") || symbol;
				if (!symbol) return;
				openTickerSymbolChart(symbol, name).catch(console.warn);
			});
			document.getElementById("marketWorkspacePanel").addEventListener("click", (event) => {
				if (event.target instanceof Element && event.target.closest("[data-market-open-dragon]")) {
					setSecurityTab("dragon");
					return;
				}
				const board = event.target instanceof Element ? event.target.closest("[data-market-board-code]") : null;
				if (board) {
					loadMarketBoardDetail(board.getAttribute("data-market-board-name"), board.getAttribute("data-market-board-code"), board.getAttribute("data-market-board-kind") || "industry").catch(console.warn);
					return;
				}
				const direction = event.target instanceof Element ? event.target.closest("[data-market-direction]") : null;
				if (direction) {
					marketDirectionMode = direction.getAttribute("data-market-direction") === "concept" ? "concept" : "industry";
					renderMarketWorkspace();
					reportSize();
					return;
				}
				const ranking = event.target instanceof Element ? event.target.closest("[data-market-ranking]") : null;
				if (ranking) {
					ranking.getAttribute("data-market-ranking");
					renderMarketWorkspace();
					reportSize();
					return;
				}
				const item = event.target instanceof Element ? event.target.closest("[data-ticker-symbol]") : null;
				if (!item) return;
				const symbol = item.getAttribute("data-ticker-symbol");
				const name = item.getAttribute("data-ticker-name") || symbol;
				if (symbol) openTickerSymbolChart(symbol, name).catch(console.warn);
			});
			document.getElementById("timebar").addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("[data-range]") : null;
				if (button) setRange(button.getAttribute("data-range")).catch(console.warn);
				const intervalButton = event.target instanceof Element ? event.target.closest("[data-interval]") : null;
				if (intervalButton) setInterval(intervalButton.getAttribute("data-interval")).catch(console.warn);
			});
			document.getElementById("chartZoomOutBtn").addEventListener("click", () => zoomChartViewport(-1));
			document.getElementById("chartZoomInBtn").addEventListener("click", () => zoomChartViewport(1));
			document.getElementById("customRangePopover").addEventListener("click", (event) => event.stopPropagation());
			document.getElementById("applyCustomRangeBtn").addEventListener("click", () => {
				const start = document.getElementById("customRangeStart")?.value || "";
				const end = document.getElementById("customRangeEnd")?.value || "";
				if (!dateInputTimestamp(start) || !dateInputTimestamp(end, true) || start > end) {
					showError("请填写有效的开始与结束日期");
					return;
				}
				customRangeStart = start;
				customRangeEnd = end;
				currentRangeKey = "custom";
				document.getElementById("customRangePopover").classList.remove("open");
				syncTimeControls();
				saveWorkspacePreferences();
				if (currentSymbol) renderLocalChartWithFeedback().catch(console.warn);
			});
			document.getElementById("searchResults").addEventListener("click", (event) => {
				if (event.target instanceof Element && event.target.closest("[data-search-retry]")) {
					searchSymbols(document.getElementById("symbolSearchInput")?.value).catch(console.warn);
					return;
				}
				const button = event.target instanceof Element ? event.target.closest("[data-symbol]") : null;
				if (!button) return;
				symbolSearchActiveIndex = Number(button.getAttribute("data-search-index"));
				openTickerSymbolChart(button.getAttribute("data-symbol"), button.getAttribute("data-name")).catch(console.warn);
			});
			document.getElementById("sectorWorkspacePanel").addEventListener("click", (event) => {
				const button = event.target instanceof Element ? event.target.closest("[data-related-etf-symbol]") : null;
				if (!button) return;
				const symbol = button.getAttribute("data-related-etf-symbol");
				const name = button.getAttribute("data-related-etf-name") || symbol;
				if (symbol) openTickerSymbolChart(symbol, name).catch(console.warn);
			});
			document.addEventListener("keydown", (event) => {
				if (event.isComposing || event.keyCode === 229) return;
				const editable = (event.target instanceof HTMLElement ? event.target : null)?.matches("input, textarea, select, [contenteditable='true']");
				if (event.key === "/" && !editable) {
					event.preventDefault();
					const input = document.getElementById("symbolSearchInput");
					input?.focus();
					input?.select();
				} else if (event.key === "0" && !editable) {
					event.preventDefault();
					resetChartViewport();
				} else if (event.key === "Escape") {
					closeClearPopover();
					const welcome = document.getElementById("welcomeDialog");
					if (welcome && !welcome.hidden) {
						closeWelcome();
						return;
					}
					hideChartContextMenu();
					document.getElementById("alertPopover")?.classList.remove("open");
					document.getElementById("alertMenuBtn")?.setAttribute("aria-expanded", "false");
					document.getElementById("comparePopover")?.classList.remove("open");
					document.getElementById("compareMenuBtn")?.setAttribute("aria-expanded", "false");
					document.getElementById("levelPopover")?.classList.remove("open");
					document.getElementById("levelMenuBtn")?.setAttribute("aria-expanded", "false");
					keyLevelPlanExpanded = false;
					keyLevelsRequestVersion++;
					cancelLevelPlace();
					setSettingsOpen(false);
					closeWatchlistGroupDialog();
				}
			});
			document.addEventListener("pointerdown", (event) => {
				const target = event.target instanceof Element ? event.target : null;
				if (!target?.closest("#clearBtn, #clearPopover")) closeClearPopover();
				if (!target?.closest(".alert-menu-wrap, #alertPopover")) {
					document.getElementById("alertPopover")?.classList.remove("open");
					document.getElementById("alertMenuBtn")?.setAttribute("aria-expanded", "false");
				}
				if (!target?.closest(".compare-menu-wrap, #comparePopover")) {
					document.getElementById("comparePopover")?.classList.remove("open");
					document.getElementById("compareMenuBtn")?.setAttribute("aria-expanded", "false");
				}
				if (!target?.closest(".level-menu-wrap, #levelPopover")) {
					const levelPopover = document.getElementById("levelPopover");
					if (levelPopover?.classList.contains("open")) {
						keyLevelPlanExpanded = false;
						keyLevelsRequestVersion++;
					}
					levelPopover?.classList.remove("open");
					document.getElementById("levelMenuBtn")?.setAttribute("aria-expanded", "false");
					cancelLevelPlace();
				}
				if (!target?.closest(".settings-menu-wrap, #settingsPopover")) setSettingsOpen(false);
				if (!target?.closest("#chartContextMenu")) hideChartContextMenu();
			});
			document.getElementById("workspaceTabs").addEventListener("click", (event) => {
				const target = event.target instanceof Element ? event.target : null;
				const close = target?.closest("[data-close-tab-id]");
				if (close) {
					closeWorkspaceTab(close.getAttribute("data-close-tab-id")).catch(console.warn);
					return;
				}
				const tab = target?.closest("[data-tab-id]");
				if (tab) selectWorkspaceTab(tab.getAttribute("data-tab-id")).catch(console.warn);
			});
			document.getElementById("securityNav").addEventListener("click", (event) => {
				const target = event.target instanceof Element ? event.target.closest("[data-security-tab]") : null;
				if (!target) return;
				const tab = target.getAttribute("data-security-tab");
				setSecurityTab(tab);
				if (tab === "chart") openLauncherDefaultChart().catch(console.warn);
			});
			wireToggle("maBtn", () => maVisible, (v) => {
				maVisible = v;
			});
			wireToggle("vwapBtn", () => vwapVisible, (v) => {
				vwapVisible = v;
			});
			wireToggle("volBtn", () => volVisible, (v) => {
				volVisible = v;
			});
			wireToggle("macdBtn", () => macdVisible, (v) => {
				macdVisible = v;
			});
			wireToggle("kdjBtn", () => kdjVisible, (v) => {
				kdjVisible = v;
			});
			wireToggle("bollBtn", () => bollVisible, (v) => {
				bollVisible = v;
			});
			document.getElementById("indicatorMenuBtn").addEventListener("click", (event) => {
				event.stopPropagation();
				const popover = document.getElementById("indicatorPopover");
				const open = !popover.classList.contains("open");
				if (open) closeDrawingWorkbench();
				popover.classList.toggle("open", open);
				document.getElementById("indicatorMenuBtn").setAttribute("aria-expanded", String(open));
			});
			document.getElementById("indicatorPopover").addEventListener("click", (event) => event.stopPropagation());
			document.querySelector(".toolbar-actions").addEventListener("pointerdown", (event) => {
				if (event.target instanceof Element && !event.target.closest(".indicator-menu-wrap")) {
					document.getElementById("indicatorPopover").classList.remove("open");
					document.getElementById("indicatorMenuBtn").setAttribute("aria-expanded", "false");
				}
			});
			document.getElementById("applyIndicatorBtn").addEventListener("click", () => {
				const previous = new Set(activeIndicators());
				syncIndicatorConfigFromInputs();
				indicatorStateVersion += 1;
				saveWorkspacePreferences();
				document.getElementById("indicatorPopover").classList.remove("open");
				document.getElementById("indicatorMenuBtn").setAttribute("aria-expanded", "false");
				recalcChartHeight();
				redrawWithIndicators().then(() => {
					const nextPane = activeIndicators().find((name) => !previous.has(name) && indicatorPaneTop(name));
					if (nextPane) focusIndicatorPane(nextPane);
				}).catch(console.warn);
			});
			document.addEventListener("click", () => {
				document.getElementById("indicatorPopover").classList.remove("open");
				document.getElementById("indicatorMenuBtn").setAttribute("aria-expanded", "false");
			});
			document.addEventListener("click", (event) => {
				const target = event.target instanceof Element ? event.target : null;
				if (!target?.closest("#symbolSearch")) closeSearchResults();
				if (!target?.closest("#timebar")) document.getElementById("customRangePopover").classList.remove("open");
			});
			document.getElementById("rangeAnalyzeBtn").addEventListener("click", () => {
				submitRangeAnalyze().catch(console.warn);
			});
			bindLevelEvents();
			bindDrawingInteraction();
			document.getElementById("rangeClearBtn").addEventListener("click", () => {
				clearRangePick();
				setChartStatus("");
			});
			window.addEventListener("beforeunload", () => {
				saveWorkspacePreferences();
				hostPreferenceObserver?.disconnect();
				hostThemeMediaQuery?.removeEventListener?.("change", syncHostPreferences);
				viewResizeObserver?.disconnect();
				if (marketTickerRefreshTimer) window.clearInterval(marketTickerRefreshTimer);
				if (chartDataRetryTimer) window.clearTimeout(chartDataRetryTimer);
				if (chartLoadingHideTimer) window.clearTimeout(chartLoadingHideTimer);
				if (watchlistQuoteRefreshTimer) window.clearInterval(watchlistQuoteRefreshTimer);
				try {
					kchart && kchart.dispose && kchart.dispose();
				} catch {}
			});
			function initializeAnalysisWindow(payload) {
				if (payload?.workspace_mode === "launcher" || payload?.local_render || ![
					"day",
					"week",
					"month",
					"quarter",
					"year"
				].includes(payload?.interval)) return;
				const freshWindow = !window.__DSH_KLINE_RESTORED__ && !payload.range_key;
				const legacyAnnualWindow = payload.interval === "year" && payload.range_key === "ytd";
				if (!freshWindow && !legacyAnnualWindow) return;
				const rows = payload.chartCommands?.find((command) => command.type === "SET_CANDLES")?.rows || [];
				if (rows.length < 2) return;
				const start = Number(rows[0].time), end = Number(rows.at(-1).time);
				if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end < start) return;
				customRangeStart = dateInputValue(start);
				customRangeEnd = dateInputValue(end);
				currentRangeKey = payload.range_key = "custom";
			}
			async function init() {
				syncFtshareReferralLink();
				initInterfaceControls();
				loadWatchlist();
				loadSymbolDirectory();
				loadWorkspacePreferences();
				viewLanguage = languagePreference === "host" ? hostLanguage() : languagePreference;
				applyTheme();
				observeHostPreferences();
				if (!window.__DSH_KLINE_RESTORED__) resetIndicatorVisibility();
				initChart();
				syncToggleButtons();
				try {
					kchart?.setLocale?.(viewLanguage === "en" ? "en-US" : "zh-CN");
				} catch {}
				syncLanguageControls();
				setWatchlistRail(watchlistRailOpen, { persist: false });
				initViewScrollbar();
				initCanvasResizer();
				refreshIndexCompareCapability();
				if (window.ResizeObserver) {
					viewResizeObserver = new ResizeObserver(() => {
						if (window.__DSH_KLINE_DISPOSED__) return;
						if (watchlistRailOpen && document.getElementById("viewShell")?.clientWidth < 600) setWatchlistRail(false, { persist: false });
						applyViewportHeight(null);
						recalcChartHeight();
					});
					viewResizeObserver.observe(document.documentElement);
					viewResizeObserver.observe(document.getElementById("viewScroll"));
					viewResizeObserver.observe(document.getElementById("viewShell"));
					viewResizeObserver.observe(document.getElementById("viewContent"));
				}
				const payload = window.__DSH_CHART_SESSION__;
				if (!payload || !Array.isArray(payload.chartCommands)) {
					setChartStatus("图表会话不可用");
					showError("图表会话已失效，请在 dsh 中重新运行 analyze_kline。");
					return;
				}
				initializeAnalysisWindow(payload);
				const isLauncher = payload.workspace_mode === "launcher";
				if (isLauncher) if (embedded) setSecurityTab("chart");
				else {
					startMarketTickerRefresh();
					setSecurityTab("market");
				}
				else {
					rememberAnalysisCommands(payload);
					await handleToolResult({ structuredContent: payload });
				}
				if (window.__DSH_KLINE_DISPOSED__) return;
				if (rangePickStart && rangePickEnd) {
					drawRangeHighlight();
					publishSelection(rangeSelection(rangePickStart.candle, rangePickEnd.candle));
				}
				if (!isLauncher) startMarketTickerRefresh();
				window.setTimeout(() => {
					if (window.__DSH_KLINE_DISPOSED__) return;
					syncWatchlistFromService().catch(console.warn);
					startWatchlistQuoteRefresh();
					scheduleSymbolDirectoryRefresh();
				}, MARKET_BACKGROUND_DELAY_MS);
				if (!embedded) window.setTimeout(showWelcomeIfFirstRun, 300);
				reportSize();
				setChartStatus(isLauncher ? "搜索股票名称或代码开始查看 K 线" : "");
			}
			const booted = init().catch((error) => {
				if (window.__DSH_KLINE_DISPOSED__) return;
				console.error("dsh_kline chart init", error);
				showError(`图表初始化失败：${String(error?.message || error)}`);
			});
			if (embedded) window.__DSH_KLINE_EMBED__ = {
				ready: booted,
				openSymbol(symbol, name) {
					if (window.__DSH_KLINE_DISPOSED__) return Promise.resolve();
					if (typeof symbol !== "string" || symbol.length === 0) return Promise.resolve();
					setSecurityTab("chart");
					return openSymbol(symbol, name || symbol);
				},
				currentSymbol: () => currentSymbol,
				setTheme: setHostTheme
			};
			const embed = window.__DSH_KLINE_EMBED__;
			if (embed !== void 0 && typeof dependencies.onReady === "function") embed.ready.then(() => {
				if (!controller.signal.aborted) dependencies.onReady(embed);
			}, () => {});
			return () => {
				contextPublisher.dispose();
				lifecycle.dispose();
				controller.abort();
				root.innerHTML = "";
			};
		}
		function createScopedDocument(root, host, body) {
			const realDocument = globalThis.document;
			return new Proxy(realDocument, { get(target, property) {
				if (property === "documentElement") return host;
				if (property === "body") return body;
				if (property === "activeElement") return root.activeElement;
				if (property === "getElementById") return (id) => root.getElementById(id);
				if (property === "querySelector") return (selector) => root.querySelector(selector);
				if (property === "querySelectorAll") return (selector) => root.querySelectorAll(selector);
				if (property === "addEventListener") return (...args) => root.addEventListener(...args);
				if (property === "removeEventListener") return (...args) => root.removeEventListener(...args);
				const value = Reflect.get(target, property, target);
				return typeof value === "function" ? value.bind(target) : value;
			} });
		}
		function createScopedWindow(host, payload, dependencies) {
			const realWindow = globalThis.window;
			const local = /* @__PURE__ */ new Map([["__DSH_CHART_SESSION__", payload]]);
			local.set("localStorage", dependencies.storage);
			local.set("__DSH_KLINE_RESTORED__", dependencies.restored);
			local.set("__DSH_KLINE_SAVE_VIEW__", dependencies.saveView);
			local.set("__DSH_KLINE_DISPOSED__", false);
			local.set("__DSH_KLINE_INTERFACE__", dependencies.interfaceMode);
			local.set("__DSH_KLINE_EMBEDDED__", dependencies.embedded === true);
			local.set("__DSH_KLINE_THEME__", dependencies.theme);
			if (dependencies.klinecharts) {
				local.set("klinecharts", dependencies.klinecharts);
				local.set("__FTV_KLINECHARTS_VENDOR__", {
					started: true,
					source: "client_dependency"
				});
			}
			const listeners = [];
			const intervals = /* @__PURE__ */ new Set();
			const timeouts = /* @__PURE__ */ new Set();
			return {
				window: new Proxy(realWindow, {
					get(target, property) {
						if (local.has(property)) return local.get(property);
						if (property === "innerHeight") return host.clientHeight || target.innerHeight;
						if (property === "addEventListener") return (type, listener, options) => {
							listeners.push([
								type,
								listener,
								options
							]);
							target.addEventListener(type, listener, options);
						};
						if (property === "removeEventListener") return (type, listener, options) => target.removeEventListener(type, listener, options);
						if (property === "setInterval") return (handler, timeout, ...args) => {
							if (local.get("__DSH_KLINE_DISPOSED__")) return void 0;
							const id = target.setInterval(handler, timeout, ...args);
							intervals.add(id);
							return id;
						};
						if (property === "clearInterval") return (id) => {
							intervals.delete(id);
							target.clearInterval(id);
						};
						if (property === "setTimeout") return (handler, timeout, ...args) => {
							if (local.get("__DSH_KLINE_DISPOSED__")) return void 0;
							const id = target.setTimeout(handler, timeout, ...args);
							timeouts.add(id);
							return id;
						};
						if (property === "clearTimeout") return (id) => {
							timeouts.delete(id);
							target.clearTimeout(id);
						};
						const value = Reflect.get(target, property, target);
						return typeof value === "function" ? value.bind(target) : value;
					},
					set(_target, property, value) {
						local.set(property, value);
						return true;
					}
				}),
				dispose() {
					local.set("__DSH_KLINE_DISPOSED__", true);
					for (const [type, listener] of listeners) if (type === "beforeunload") try {
						listener(new Event("beforeunload"));
					} catch {}
					for (const [type, listener, options] of listeners) realWindow.removeEventListener(type, listener, options);
					for (const id of intervals) realWindow.clearInterval(id);
					for (const id of timeouts) realWindow.clearTimeout(id);
				}
			};
		}
		//#endregion
		//#region src/client/chart-handoff.ts
		/** Distinguish live appends from history hydration using the host's delta. */
		function observeLiveCharts(initial) {
			let revision = initial.revision;
			let previous = latestChartFromEvents(initial.entries);
			return (window) => {
				if (typeof window.revision !== "number" || !window.change || window.revision === revision) return;
				revision = window.revision;
				const next = latestChartFromEvents(window.entries);
				const changed = next && (next.session !== previous?.session || next.order !== previous?.order);
				previous = next;
				return window.change.kind === "append" && changed ? next : void 0;
			};
		}
		const liveCharts = /* @__PURE__ */ new WeakMap();
		function handoffLiveChart(sessions, conversationId, reference) {
			if (currentConversationId(sessions.list.getSnapshot()) !== conversationId) return;
			let charts = liveCharts.get(sessions);
			if (!charts) liveCharts.set(sessions, charts = /* @__PURE__ */ new Map());
			const previous = charts.get(conversationId);
			if (!previous || reference.order >= previous.order) charts.set(conversationId, reference);
		}
		function liveChartFor(sessions, conversationId) {
			if (!conversationId || currentConversationId(sessions.list.getSnapshot()) !== conversationId) return;
			return liveCharts.get(sessions)?.get(conversationId);
		}
		//#endregion
		//#region src/client/chart-session-resolver.ts
		const EMPTY_CONVERSATION = { nodes: [] };
		const EMPTY_EVENTS = { entries: [] };
		function useChartReference(sessions, conversationId, onNewChart) {
			const readyForNewCharts = (0, react.useRef)(false);
			const binding = conversationId ? sessions.binding(conversationId) : void 0;
			const face = binding?.eventSource ? void 0 : binding?.session;
			const conversation = (0, react.useSyncExternalStore)((listener) => face?.subscribe(listener) ?? (() => {}), () => face?.getSnapshot() ?? EMPTY_CONVERSATION);
			const eventSource = binding?.eventSource;
			const liveEvent = (0, react.useRef)();
			const observe = (0, react.useMemo)(() => observeLiveCharts(eventSource?.getSnapshot() ?? EMPTY_EVENTS), [eventSource]);
			const events = (0, react.useSyncExternalStore)((listener) => eventSource?.subscribe(() => {
				const next = observe(eventSource.getSnapshot());
				if (next) liveEvent.current = next;
				listener();
			}) ?? (() => {}), () => eventSource?.getSnapshot() ?? EMPTY_EVENTS);
			const discovered = (0, react.useMemo)(() => eventSource ? latestChartFromEvents(events.entries) : latestChart(conversation.nodes ?? []), [
				eventSource,
				events.entries,
				conversation.nodes
			]);
			const initialChartSession = (0, react.useRef)(discovered?.session);
			const [reference, setReference] = (0, react.useState)();
			(0, react.useEffect)(() => {
				if (!conversationId || currentConversationId(sessions.list.getSnapshot()) !== conversationId) return;
				const controller = new AbortController();
				fetch("/dsh-kline/recovery?conversation=" + encodeURIComponent(conversationId), {
					cache: "no-store",
					signal: controller.signal
				}).then((response) => response.json()).then((saved) => {
					if (controller.signal.aborted || saved?.ok !== true || saved.recovery !== true || saved.conversation_id !== conversationId || !/^[A-Za-z0-9_-]{32}$/.test(saved.session) || !Number.isSafeInteger(saved.published_at)) return;
					if (!Array.isArray(saved.recovery_source_sessions) || saved.recovery_source_sessions.some((token) => typeof token !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(token))) return;
					const next = {
						session: saved.session,
						order: 0,
						recovery: true,
						recoverySourceSessions: saved.recovery_source_sessions
					};
					setReference((current) => !current || next.recoverySourceSessions.includes(current.session) ? next : current);
				}).catch(() => {});
				return () => controller.abort();
			}, [conversationId, sessions]);
			(0, react.useEffect)(() => {
				const timer = window.setTimeout(() => {
					readyForNewCharts.current = true;
				}, 350);
				return () => {
					window.clearTimeout(timer);
				};
			}, [conversationId]);
			(0, react.useEffect)(() => {
				if (!conversationId || !discovered || reference && reference.order >= discovered.order) return;
				if (reference?.recovery && reference.recoverySourceSessions?.includes(discovered.session)) return;
				setReference(discovered);
				const explicitLive = liveEvent.current?.session === discovered.session && liveEvent.current?.order === discovered.order;
				const legacyLive = events.revision === void 0 && readyForNewCharts.current && discovered.session !== initialChartSession.current;
				if ((explicitLive || legacyLive) && currentConversationId(sessions.list.getSnapshot()) === conversationId) {
					handoffLiveChart(sessions, conversationId, discovered);
					onNewChart?.(discovered);
				}
			}, [
				conversationId,
				discovered?.session,
				discovered?.order,
				reference,
				onNewChart
			]);
			return reference;
		}
		//#endregion
		//#region src/client/version.ts
		function isNewerStableVersion(candidate, current) {
			const next = /^(\d+)\.(\d+)\.(\d+)$/.exec(candidate);
			const installed = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(current);
			if (!next || !installed) return false;
			for (let index = 1; index <= 3; index++) {
				const difference = Number(next[index]) - Number(installed[index]);
				if (difference) return difference > 0;
			}
			return Boolean(installed[4]);
		}
		//#endregion
		//#region src/client/mode-preferences.ts
		const DISPLAY_MODE_KEY = "dsh-kline:display-mode:v1";
		const AUTO_OPEN_KEY = "dsh-kline:auto-open-after-analysis:v1";
		const UI_SEEN_KEY = "dsh-kline:ui-change-seen:v0.2.0";
		const InterfaceContext = (0, react.createContext)({
			preference: "classic",
			mode: "classic",
			available: false
		});
		function readDisplayMode(storage = globalThis.localStorage) {
			try {
				const value = storage.getItem(DISPLAY_MODE_KEY);
				return value === "better-sidebar" ? value : "classic";
			} catch {
				return "classic";
			}
		}
		function resolveDisplayMode(preference, available, host) {
			if (host?.entry === "tab") return available ? "better-sidebar" : "classic";
			return preference === "better-sidebar" && available ? "better-sidebar" : "classic";
		}
		/**
		* Whether the floating classic launcher is drawn for this frame.
		*
		* Upstream keeps it for classic mode and for screens without a Session, where
		* the tab body cannot live yet. A host that declared `entry: 'tab'` owns the
		* chart entry instead, so it never draws the launcher.
		* @param host - the host options, if the host provided any.
		* @param mode - the interface mode this frame resolved to.
		* @param hasConversation - whether a Session exists to host a tab body.
		*/
		function shouldDrawClassicLauncher(host, mode, hasConversation) {
			if (host?.entry === "tab") return false;
			return mode === "classic" || !hasConversation;
		}
		function readAutoOpen(storage = globalThis.localStorage) {
			try {
				return storage.getItem(AUTO_OPEN_KEY) !== "false";
			} catch {
				return true;
			}
		}
		//#endregion
		//#region src/client/host-options.ts
		let current;
		const listeners = /* @__PURE__ */ new Set();
		/** The options the active host provided, if it provided any. */
		function readHostOptions() {
			return current;
		}
		/** Subscribe to host option changes; the router repaints when they arrive. */
		function subscribeHostOptions(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		}
		/**
		* Take the options a host provided.
		*
		* Unknown or malformed values are dropped rather than trusted, so this stays a
		* closed contract: only the switches this build understands ever take effect.
		* @param value - the service value, or undefined when the host withdrew it.
		*/
		function setHostOptions(value) {
			const raw = value ?? {};
			const next = {};
			if (raw.entry === "tab") next.entry = "tab";
			if (raw.onboarding === "off") next.onboarding = "off";
			current = Object.keys(next).length === 0 ? void 0 : next;
			for (const listener of [...listeners]) listener();
		}
		//#endregion
		//#region src/client/ui-onboarding.ts
		const ONBOARDING_KEY = "dsh-kline:onboarding-version:v2";
		let existingUser;
		function hasPreviousUsage(storage) {
			try {
				if (storage.getItem("dsh_kline_welcome_seen_v1") === "1") return true;
				for (let i = 0; i < storage.length; i++) {
					const key = storage.key(i) || "";
					if (key.startsWith("dsh-kline:conversation:") || key === "dsh-kline.workspace.v1") return true;
				}
			} catch {}
			return false;
		}
		function captureOnboarding(storage = globalThis.localStorage) {
			existingUser ??= hasPreviousUsage(storage);
		}
		function onboardingKind(storage = globalThis.localStorage, host = readHostOptions()) {
			if (host?.onboarding === "off") return "none";
			captureOnboarding(storage);
			return classifyOnboarding(storage, existingUser === true);
		}
		function classifyOnboarding(storage, previousUsage) {
			try {
				if (storage.getItem("dsh-kline:ui-change-seen:v0.2.0")) return "none";
				return previousUsage ? "upgrade" : "first";
			} catch {
				return "none";
			}
		}
		function acknowledgeOnboarding(storage = globalThis.localStorage) {
			try {
				storage.setItem(UI_SEEN_KEY, "1");
				storage.setItem(ONBOARDING_KEY, "0.2.0");
				storage.setItem("dsh_kline_welcome_seen_v1", "1");
			} catch {}
		}
		//#endregion
		//#region src/client/embed.ts
		/**
		* The attributes an embedded host turns on. The sidebar passes the defaults and
		* gets `{}` — no attribute, so none of the embedding CSS can ever match it.
		*/
		function klineHostDataset({ embedded = false, chrome = "full" } = {}) {
			const dataset = {};
			if (embedded) dataset["data-embedded"] = "";
			if (chrome !== "full") dataset["data-chrome"] = chrome;
			return dataset;
		}
		/** Normalize host identities using the chart's input conventions, retaining the market. */
		function symbolKey(value) {
			const raw = String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
			const exchanges = {
				SH: "XSHG",
				SZ: "XSHE",
				BJ: "BJSE"
			};
			const prefixed = raw.match(/^(SH|SZ|BJ)(\d{6})$/);
			if (prefixed) return `${prefixed[2]}.${exchanges[prefixed[1]]}`;
			const suffixed = raw.match(/^(\d{1,6})\.(SH|SZ|BJ|XSHG|XSHE|BJSE|HK|HKG)$/);
			if (suffixed) {
				const market = exchanges[suffixed[2]] || (suffixed[2] === "HKG" ? "HK" : suffixed[2]);
				return `${market === "HK" ? suffixed[1].padStart(5, "0") : suffixed[1]}.${market}`;
			}
			const us = raw.match(/^([A-Z][A-Z0-9._-]{0,15})\.(US|NASDAQ|NYSE)$/);
			if (us) return `${us[1]}.US`;
			if (/^\d{6}$/.test(raw)) return `${raw}.${raw.startsWith("6") ? "XSHG" : "XSHE"}`;
			if (/^\d{1,5}$/.test(raw)) return `${raw.padStart(5, "0")}.HK`;
			if (/^[A-Z][A-Z0-9_-]{0,15}$/.test(raw)) return `${raw}.US`;
			return raw;
		}
		/** Only an exact normalized identity is the same instrument; empty never matches. */
		function sameSymbol(left, right) {
			const a = symbolKey(left);
			const b = symbolKey(right);
			return a !== "" && a === b;
		}
		//#endregion
		//#region src/client/KlineContent.tsx
		const STANDALONE_CHART_PAYLOAD = {
			ok: true,
			workspace_mode: "launcher",
			default_symbol: "000001.XSHG",
			default_name: "上证指数",
			symbol: "",
			name: "",
			interval: "day",
			range_key: "ytd",
			chartCommands: []
		};
		function standaloneChartSession(conversationId) {
			return `standalone:${conversationId ?? "global"}`;
		}
		function standaloneWorkspaceScope(conversationId) {
			return `direct:${conversationId ?? "global"}`;
		}
		function isSymbolLikeName(value, symbol) {
			const text = String(value ?? "").trim();
			const normalizedSymbol = String(symbol ?? "").trim().toUpperCase();
			if (!text) return true;
			if (normalizedSymbol && text.toUpperCase() === normalizedSymbol) return true;
			const bareSymbol = normalizedSymbol.split(".", 1)[0];
			return text.toUpperCase() === bareSymbol;
		}
		function NativeKlineApp({ session, conversationId, ownerConversationId, visible = true, onIdentity }) {
			const host = (0, react.useRef)(null);
			const visibility = (0, react.useRef)(visible);
			visibility.current = visible;
			const contextNotice = (0, react.useRef)(() => {});
			(0, react.useEffect)(() => contextNotice.current(), [visible]);
			const interfaceMode = {
				...(0, react.useContext)(InterfaceContext),
				onboardingKind,
				acknowledgeOnboarding
			};
			const [error, setError] = (0, react.useState)("");
			(0, react.useEffect)(() => {
				let active = true;
				const controller = new AbortController();
				let dispose;
				Promise.all([fetch(session.recovery ? `/dsh-kline/recovery?conversation=${encodeURIComponent(ownerConversationId ?? "")}` : `/dsh-kline/data?session=${encodeURIComponent(session.session)}`, {
					cache: "no-store",
					signal: controller.signal
				}).then((response) => response.json()), loadKlinecharts()]).then(([result, klinecharts]) => {
					if (!active || !host.current) return;
					if (!result?.ok || !result?.payload) throw new Error(result?.message || "图表会话不可用");
					if (session.recovery && (result.session !== session.session || result.conversation_id !== ownerConversationId)) throw new Error("图表恢复来源已变化，请重新打开当前对话。");
					dispose = mountKlineView(host.current.shadowRoot || host.current.attachShadow({ mode: "open" }), result.payload, {
						klinecharts,
						conversationId,
						ownerConversationId,
						isVisible: () => visibility.current,
						onContextPublisher: (publisher) => {
							contextNotice.current = publisher.notify;
						},
						chartSession: session.session,
						onIdentity,
						interfaceMode
					});
				}).catch((reason) => active && setError(String(reason?.message || reason)));
				return () => {
					active = false;
					controller.abort();
					dispose?.();
				};
			}, [session.session, conversationId]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-kline-native-host",
				style: {
					width: "100%",
					height: "100%",
					overflow: "hidden"
				},
				ref: host,
				children: error && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsh-kline-error",
					role: "alert",
					children: error
				})
			});
		}
		function StandaloneKlineApp({ conversationId, ownerConversationId, visible = true, onIdentity, embedded = false, chrome = "full", theme, symbol, name }) {
			const host = (0, react.useRef)(null);
			const visibility = (0, react.useRef)(visible);
			visibility.current = visible;
			const contextNotice = (0, react.useRef)(() => {});
			const themeAtMount = (0, react.useRef)(theme);
			(0, react.useEffect)(() => contextNotice.current(), [visible]);
			const interfaceMode = {
				...(0, react.useContext)(InterfaceContext),
				onboardingKind,
				acknowledgeOnboarding
			};
			const [error, setError] = (0, react.useState)("");
			const [ready, setReady] = (0, react.useState)(false);
			const bridge = (0, react.useRef)(null);
			(0, react.useEffect)(() => {
				let active = true;
				let dispose;
				setReady(false);
				bridge.current = null;
				loadKlinecharts().then((klinecharts) => {
					if (!active || !host.current) return;
					dispose = mountKlineView(host.current.shadowRoot || host.current.attachShadow({ mode: "open" }), STANDALONE_CHART_PAYLOAD, {
						klinecharts,
						conversationId,
						ownerConversationId,
						isVisible: () => visibility.current,
						onContextPublisher: (publisher) => {
							contextNotice.current = publisher.notify;
						},
						chartSession: standaloneChartSession(conversationId),
						onIdentity,
						interfaceMode,
						embedded,
						theme: themeAtMount.current,
						onReady: (api) => {
							bridge.current = api;
							setReady(true);
						}
					});
				}).catch((reason) => active && setError(String(reason?.message || reason)));
				return () => {
					active = false;
					dispose?.();
				};
			}, [
				conversationId,
				onIdentity,
				embedded
			]);
			(0, react.useEffect)(() => {
				if (!ready || symbol === void 0 || symbol === "") return;
				if (sameSymbol(bridge.current?.currentSymbol(), symbol)) return;
				bridge.current?.openSymbol(symbol, name).catch(() => {});
			}, [
				ready,
				symbol,
				name
			]);
			(0, react.useEffect)(() => {
				if (!ready) return;
				bridge.current?.setTheme(theme ?? "host");
			}, [ready, theme]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-kline-native-host",
				...klineHostDataset({
					embedded,
					chrome
				}),
				style: {
					width: "100%",
					height: "100%",
					overflow: "hidden"
				},
				ref: host,
				children: error && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsh-kline-error",
					role: "alert",
					children: error
				})
			});
		}
		function loadKlinecharts() {
			const loaded = () => typeof window.klinecharts?.init === "function" ? window.klinecharts : void 0;
			if (loaded()) return Promise.resolve(loaded());
			if (window.__dshKlineVendorPromise) return window.__dshKlineVendorPromise;
			window.__dshKlineVendorPromise = new Promise((resolve, reject) => {
				const script = document.createElement("script");
				script.src = "/dsh-kline/vendor/klinecharts.min.js";
				script.async = true;
				script.dataset.dshKlineVendor = "true";
				script.onload = () => loaded() ? resolve(loaded()) : reject(/* @__PURE__ */ new Error("KLineCharts 已下载但没有正确初始化"));
				script.onerror = () => reject(/* @__PURE__ */ new Error("KLineCharts 加载失败"));
				document.head.appendChild(script);
			}).catch((error) => {
				window.__dshKlineVendorPromise = void 0;
				document.querySelector("script[data-dsh-kline-vendor=\"true\"]")?.remove();
				throw error;
			});
			return window.__dshKlineVendorPromise;
		}
		//#endregion
		//#region src/client/ClassicShell.tsx
		const PANEL_MIN = 420;
		const PANEL_MAX = 920;
		const PANEL_DEFAULT = 680;
		const SESSION_ENDPOINT = "/dsh-kline/session";
		const STORAGE_KEY = "dsh-kline:sidebar:v1";
		const CURRENT_VERSION = PACKAGE_VERSION;
		const LATEST_RELEASE_URL = "https://api.github.com/repos/FTShare-Lab/dsh_kline/releases/latest";
		function ClassicShell({ sessions }) {
			(0, react.useEffect)(() => {
				installStyles();
				return () => {
					document.getElementById("dsh-kline-sidebar-styles")?.remove();
					document.documentElement.style.removeProperty("--dsh-kline-sidebar-width");
				};
			}, []);
			const conversationId = currentConversationId((0, react.useSyncExternalStore)((listener) => sessions.list.subscribe(listener), () => sessions.list.getSnapshot()));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(KlineSidebar, {
				conversationId,
				sessions
			}, conversationId ?? "no-conversation");
		}
		function KlineSidebar({ conversationId, sessions }) {
			const [state, setState] = (0, react.useState)(readState);
			const reference = useChartReference(sessions, conversationId, (0, react.useCallback)(() => setState((current) => ({
				...current,
				open: true
			})), []));
			const [session, setSession] = (0, react.useState)();
			const [workspaceIdentity, setWorkspaceIdentity] = (0, react.useState)();
			const [available, setAvailable] = (0, react.useState)(true);
			const [update, setUpdate] = (0, react.useState)();
			const drag = (0, react.useRef)();
			const compact = useCompactLayout();
			const panelWidth = compact ? window.innerWidth : state.width;
			const reservedWidth = state.open && !compact ? panelWidth : 0;
			(0, react.useEffect)(() => {
				document.documentElement.style.setProperty("--dsh-kline-sidebar-width", `${reservedWidth}px`);
				writeState(state);
			}, [reservedWidth, state]);
			(0, react.useEffect)(() => {
				let active = true;
				const controller = new AbortController();
				setSession(void 0);
				if (!reference) return;
				const refresh = async () => {
					try {
						const response = await fetch(reference.recovery ? `/dsh-kline/recovery?conversation=${encodeURIComponent(conversationId ?? "")}` : `${SESSION_ENDPOINT}?session=${encodeURIComponent(reference.session)}`, {
							cache: "no-store",
							signal: controller.signal
						});
						const payload = await response.json();
						if (!active) return;
						if (response.ok && payload.ok === true && typeof payload.session === "string") {
							setSession({
								...payload,
								recovery: reference.recovery
							});
							setAvailable(true);
						} else setAvailable(response.ok);
					} catch {
						if (active) setAvailable(false);
					}
				};
				refresh();
				return () => {
					active = false;
					controller.abort();
				};
			}, [reference?.session]);
			(0, react.useEffect)(() => {
				let active = true;
				checkForUpdate().then((result) => {
					if (active) setUpdate(result);
				});
				return () => {
					active = false;
				};
			}, []);
			const setOpen = (open) => setState((current) => ({
				...current,
				open
			}));
			const setStandaloneIdentity = (0, react.useCallback)((symbol, name) => {
				setWorkspaceIdentity({
					symbol,
					name
				});
			}, []);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: `dsh-kline-rail ${state.open ? "is-open" : ""}`,
				"aria-label": state.open ? "收起 K 线侧栏" : "打开 K 线侧栏",
				"aria-expanded": state.open,
				title: state.open ? "收起 K 线侧栏" : "打开 K 线侧栏",
				onClick: () => setOpen(!state.open),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					"aria-hidden": "true",
					children: "K"
				})
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("aside", {
				className: `dsh-kline-panel ${state.open ? "" : "is-hidden"}`,
				style: { width: panelWidth },
				"aria-label": "K 线分析侧栏",
				"aria-hidden": !state.open,
				children: [
					!compact && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-kline-resize",
						role: "separator",
						"aria-label": "调整 K 线侧栏宽度",
						"aria-orientation": "vertical",
						"aria-valuemin": PANEL_MIN,
						"aria-valuemax": PANEL_MAX,
						"aria-valuenow": panelWidth,
						tabIndex: 0,
						onKeyDown: (event) => {
							const next = keyboardWidth(event.key, state.width);
							if (next === void 0) return;
							event.preventDefault();
							setState((current) => ({
								...current,
								width: next
							}));
						},
						onPointerDown: (event) => {
							event.currentTarget.setPointerCapture(event.pointerId);
							drag.current = {
								startX: event.clientX,
								startWidth: state.width
							};
						},
						onPointerMove: (event) => {
							if (!event.currentTarget.hasPointerCapture(event.pointerId) || drag.current === void 0) return;
							const width = clampWidth(drag.current.startWidth + drag.current.startX - event.clientX);
							setState((current) => ({
								...current,
								width
							}));
						},
						onPointerUp: (event) => {
							if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
							drag.current = void 0;
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						className: "dsh-kline-header",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: session?.name && !isSymbolLikeName(session.name, session.symbol) ? session.name : workspaceIdentity?.name && !isSymbolLikeName(workspaceIdentity.name, workspaceIdentity.symbol) ? workspaceIdentity.name : "K 线分析" }), (session?.symbol ?? workspaceIdentity?.symbol) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("small", { children: session?.symbol ?? workspaceIdentity?.symbol })] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							"aria-label": "关闭 K 线侧栏",
							title: "关闭",
							onClick: () => setOpen(false),
							children: "x"
						})]
					}),
					update && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh-kline-update",
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: ["发现新版本 v", update.version] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
							href: update.url,
							target: "_blank",
							rel: "noreferrer",
							children: "查看更新"
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-kline-content",
						children: session ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NativeKlineApp, {
							session,
							conversationId: conversationId ?? "standalone",
							ownerConversationId: conversationId,
							visible: state.open,
							onIdentity: (symbol, name) => setSession((current) => current ? {
								...current,
								symbol,
								name
							} : current)
						}, session.session) : available ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(StandaloneKlineApp, {
							conversationId: standaloneWorkspaceScope(conversationId),
							ownerConversationId: conversationId,
							visible: state.open,
							onIdentity: setStandaloneIdentity
						}, standaloneChartSession(conversationId)) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-kline-empty",
							role: "status",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: "图表服务未连接" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "请检查 dsh_kline MCP 状态" })]
						})
					})
				]
			})] });
		}
		async function checkForUpdate() {
			try {
				const response = await fetch(LATEST_RELEASE_URL, {
					cache: "no-store",
					headers: { Accept: "application/vnd.github+json" }
				});
				if (!response.ok) return void 0;
				const release = await response.json();
				const version = typeof release.tag_name === "string" ? release.tag_name.replace(/^v/i, "") : "";
				const url = typeof release.html_url === "string" ? release.html_url : "";
				if (release.prerelease === true || !url.startsWith("https://github.com/FTShare-Lab/dsh_kline/releases/") || !isNewerStableVersion(version, CURRENT_VERSION)) return void 0;
				return {
					version,
					url
				};
			} catch {
				return;
			}
		}
		function useCompactLayout() {
			const [compact, setCompact] = (0, react.useState)(() => window.innerWidth <= 900);
			(0, react.useEffect)(() => {
				const update = () => setCompact(window.innerWidth <= 900);
				window.addEventListener("resize", update);
				return () => window.removeEventListener("resize", update);
			}, []);
			return compact;
		}
		function keyboardWidth(key, width) {
			if (key === "Home") return PANEL_MIN;
			if (key === "End") return PANEL_MAX;
			if (key === "ArrowLeft") return clampWidth(width - 20);
			if (key === "ArrowRight") return clampWidth(width + 20);
		}
		function clampWidth(width) {
			return Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(width)));
		}
		function readState() {
			try {
				const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
				return {
					open: typeof value.open === "boolean" ? value.open : true,
					width: clampWidth(typeof value.width === "number" ? value.width : PANEL_DEFAULT)
				};
			} catch {
				return {
					open: true,
					width: PANEL_DEFAULT
				};
			}
		}
		function writeState(state) {
			try {
				window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
			} catch {}
		}
		function installStyles() {
			if (document.getElementById("dsh-kline-sidebar-styles")) return;
			const style = document.createElement("style");
			style.id = "dsh-kline-sidebar-styles";
			style.textContent = `
    :root { --dsh-kline-sidebar-width: 0px; }
    #root { margin-right: calc(var(--dsh-sidebar-width, 0px) + var(--dsh-kline-sidebar-width)); transition: margin-right .2s ease; }
    .dsh-kline-panel { position: fixed; z-index: 52; top: 0; right: var(--dsh-sidebar-width, 0px); bottom: 0; display: flex; box-sizing: border-box; max-width: 100vw; flex-direction: column; overflow: hidden; border-left: 1px solid var(--dsw-alias-border-l2, #d9dde5); color: var(--dsw-alias-label-primary, #172033); background: var(--dsw-specific-sidebar-fill, #fff); box-shadow: -8px 0 24px rgb(19 32 54 / 8%); transition: transform .2s ease, visibility 0s; }
    .dsh-kline-panel.is-hidden { visibility: hidden; pointer-events: none; transform: translateX(102%); transition: transform .2s ease, visibility 0s linear .2s; }
    .dsh-kline-header { display: flex; min-height: 54px; align-items: center; justify-content: space-between; gap: 12px; padding: 0 14px 0 18px; border-bottom: 1px solid var(--dsw-alias-border-l2, #d9dde5); background: var(--dsw-specific-sidebar-fill, #fff); }
    .dsh-kline-header > div { display: flex; min-width: 0; align-items: baseline; gap: 8px; }
    .dsh-kline-header strong { overflow: hidden; font-size: 14px; line-height: 20px; text-overflow: ellipsis; white-space: nowrap; }
    .dsh-kline-header small { color: var(--dsw-alias-label-tertiary, #7a8495); font-size: 11px; white-space: nowrap; }
    .dsh-kline-header button { display: inline-flex; width: 32px; height: 32px; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 6px; color: inherit; background: transparent; cursor: pointer; font: 20px/1 system-ui; }
    .dsh-kline-header button:hover { background: var(--dsw-alias-interactive-bg-hover, #eef1f5); }
    .dsh-kline-update { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 14px 7px 18px; border-bottom: 1px solid #f4c48d; color: #8a4b08; background: #fff8ef; font-size: 12px; }
    .dsh-kline-update a { color: #a65400; font-weight: 600; text-decoration: none; white-space: nowrap; }
    .dsh-kline-update a:hover { text-decoration: underline; }
    .dsh-kline-content { min-height: 0; flex: 1; overflow: hidden; background: #fff; }
    .dsh-kline-native-host { display: block; width: 100%; height: 100%; overflow: hidden; background: #fff; }
    .dsh-kline-native { display: flex; height: 100%; min-width: 340px; flex-direction: column; overflow: hidden; color: #20242b; background: #fff; font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .dsh-kline-tabs, .dsh-kline-toolbar { display: flex; flex: 0 0 auto; align-items: center; gap: 6px; padding: 7px 10px; overflow-x: auto; border-bottom: 1px solid #e7ebef; scrollbar-width: none; }
    .dsh-kline-tabs::-webkit-scrollbar, .dsh-kline-toolbar::-webkit-scrollbar { display: none; }
    .dsh-kline-tabs button, .dsh-kline-toolbar button { min-width: 42px; height: 30px; padding: 0 10px; border: 1px solid #dfe4ea; border-radius: 4px; color: #20242b; background: #f7f9fb; cursor: pointer; white-space: nowrap; }
    .dsh-kline-tabs button { border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: transparent; font-weight: 600; }
    .dsh-kline-tabs button.active { border-bottom-color: #ff6b00; color: #20242b; }
    .dsh-kline-toolbar button.active { border-color: #ff6b00; color: #fff; background: #ff6b00; }
    .dsh-kline-toolbar button:focus-visible, .dsh-kline-tabs button:focus-visible { outline: 2px solid #4d6bfe; outline-offset: 1px; }
    .dsh-kline-toolbar-separator { width: 1px; height: 22px; flex: 0 0 1px; margin: 0 2px; background: #dfe4ea; }
    .dsh-kline-indicators { padding-top: 5px; padding-bottom: 5px; }
    .dsh-kline-chart-shell { position: relative; min-height: 320px; flex: 1 1 auto; overflow: hidden; }
    .dsh-kline-chart { width: 100%; height: 100%; min-height: 320px; }
    .dsh-kline-loading { position: absolute; z-index: 2; inset: 0; display: grid; place-items: center; color: #677286; background: rgb(255 255 255 / 78%); }
    .dsh-kline-error { flex: 0 0 auto; padding: 7px 12px; color: #b42318; background: #fff1f0; }
    .dsh-kline-levels { display: flex; flex: 0 0 auto; gap: 6px; padding: 6px 10px; overflow-x: auto; border-top: 1px solid #e7ebef; scrollbar-width: none; }
    .dsh-kline-levels span { padding: 2px 6px; border-radius: 3px; color: #516070; background: #f1f4f7; white-space: nowrap; }
    .dsh-kline-pane-empty { display: grid; height: 100%; place-items: center; color: #7a8495; }
    .dsh-kline-news, .dsh-kline-overview { min-height: 0; flex: 1; overflow-y: auto; padding: 12px 16px 24px; }
    .dsh-kline-news article { padding: 12px 0; border-bottom: 1px solid #e7ebef; }
    .dsh-kline-news article > div { display: flex; align-items: baseline; gap: 8px; }
    .dsh-kline-news article span { flex: 0 0 auto; padding: 1px 5px; border-radius: 3px; color: #b54708; background: #fff3e8; font-size: 11px; }
    .dsh-kline-news a, .dsh-kline-news strong { color: #20242b; font-weight: 650; text-decoration: none; }
    .dsh-kline-news a:hover { color: #ff6b00; }
    .dsh-kline-news time, .dsh-kline-news p, .dsh-kline-overview p, .dsh-kline-news footer, .dsh-kline-overview footer { color: #7a8495; }
    .dsh-kline-news time { display: block; margin-top: 5px; font-size: 11px; }
    .dsh-kline-news p { margin: 7px 0 0; }
    .dsh-kline-overview h3 { margin: 0 0 12px; font-size: 17px; }
    .dsh-kline-facts, .dsh-kline-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 14px; }
    .dsh-kline-facts > div, .dsh-kline-metrics > div { min-width: 0; padding: 9px 10px; border: 1px solid #e7ebef; border-radius: 4px; }
    .dsh-kline-facts span, .dsh-kline-metrics span { display: block; color: #7a8495; font-size: 11px; }
    .dsh-kline-facts strong, .dsh-kline-metrics strong { display: block; overflow: hidden; margin-top: 3px; text-overflow: ellipsis; white-space: nowrap; }
    .dsh-kline-overview dl { margin: 0; }
    .dsh-kline-overview dl > div { display: grid; grid-template-columns: minmax(90px, 30%) 1fr; gap: 12px; padding: 8px 0; border-bottom: 1px solid #edf0f4; }
    .dsh-kline-overview dt { color: #7a8495; }
    .dsh-kline-overview dd { margin: 0; overflow-wrap: anywhere; }
    .dsh-kline-news footer, .dsh-kline-overview footer { margin-top: 14px; padding-top: 10px; border-top: 1px solid #e7ebef; font-size: 11px; }
    .dsh-kline-empty { display: flex; height: 100%; align-items: center; justify-content: center; flex-direction: column; gap: 6px; color: var(--dsw-alias-label-tertiary, #7a8495); text-align: center; }
    .dsh-kline-empty strong { color: var(--dsw-alias-label-secondary, #505b6c); font-size: 14px; }
    .dsh-kline-empty span { font-size: 12px; }
    /* The rail sits outside the panel, so it stays clickable without painting
       over fixed onboarding dialogs rendered inside the panel's shadow root. */
    .dsh-kline-rail { position: fixed; z-index: 51; top: 50%; right: calc(var(--dsh-sidebar-width, 0px) + var(--dsh-kline-sidebar-width) + 10px); display: inline-flex; width: 32px; height: 88px; align-items: center; justify-content: center; padding: 0; border: 1px solid var(--dsw-alias-border-l2, #d9dde5); border-radius: 6px; color: var(--dsw-alias-label-primary, #172033); background: var(--dsw-specific-sidebar-fill, #fff); box-shadow: 0 4px 14px rgb(19 32 54 / 10%); cursor: pointer; transform: translateY(-50%); transition: right .2s ease; }
    .dsh-kline-rail span { font: 700 13px/1 ui-monospace, SFMono-Regular, Menlo, monospace; }
    .dsh-kline-rail:hover { background: var(--dsw-alias-interactive-bg-hover, #eef1f5); }
    .dsh-kline-resize { position: absolute; z-index: 3; top: 0; bottom: 0; left: -4px; width: 8px; cursor: col-resize; touch-action: none; }
    .dsh-kline-resize:hover, .dsh-kline-resize:focus-visible { background: var(--dsw-alias-interactive-bg-hover-accent, #4d6bfe); outline: 0; }
    @media (max-width: 900px) {
      #root { margin-right: var(--dsh-sidebar-width, 0px); }
      .dsh-kline-panel { right: 0; width: 100vw !important; }
      .dsh-kline-rail { top: 74px; right: 10px; width: 36px; height: 36px; transform: none; }
      .dsh-kline-rail.is-open { display: none; }
      .dsh-kline-chart-shell { min-height: 280px; }
      .dsh-kline-chart { min-height: 280px; }
    }
    @media (prefers-reduced-motion: reduce) { #root, .dsh-kline-panel, .dsh-kline-rail { transition: none; } }
  `;
			document.head.appendChild(style);
		}
		//#endregion
		//#region src/client/sidebar-integration.ts
		const KLINE_TAB_ID = "ftshare-kline:chart";
		const KLINE_TAB_TITLE_ZH = "非凸 K 线助手";
		const KLINE_TAB_TITLE_EN = "FtAI K-Line";
		function klineTabTitle(locale = globalThis.navigator?.language ?? "") {
			return /^zh(?:-|$)/i.test(locale) ? KLINE_TAB_TITLE_ZH : KLINE_TAB_TITLE_EN;
		}
		function migrateKlineTabTitle(service, tab, sessionId) {
			if (tab.type !== "ftshare-kline:chart" || ![
				"K线分析 / K-line",
				"K线分析",
				"非凸K线助手 / dsh_kline",
				"非凸 K 线助手",
				"FtAI K-Line"
			].includes(tab.title ?? "") || !service.features?.includes("updateTab") || !service.features?.includes("stateSubscription") || typeof service.updateTab !== "function" || typeof service.getSnapshot !== "function") return;
			try {
				if (sessionId && service.getSnapshot()?.sessionId === sessionId) service.updateTab(tab.id, { title: klineTabTitle() });
			} catch {}
		}
		function isSidebarUsable(service) {
			return Boolean(service && typeof service.registerTab === "function" && typeof service.openTab === "function");
		}
		function cleanClassicTabs(service) {
			if (!service.features?.includes("stateSubscription") || typeof service.closeTab !== "function" || typeof service.getSnapshot !== "function" || typeof service.subscribeState !== "function") return () => {};
			let stopped = false, pending = false;
			const schedule = () => {
				if (stopped || pending) return;
				pending = true;
				queueMicrotask(() => {
					pending = false;
					if (stopped) return;
					try {
						const { sessionId, state } = service.getSnapshot() ?? {};
						if (typeof sessionId !== "string" || !sessionId || !state) return;
						const ids = /* @__PURE__ */ new Set();
						const record = (value) => typeof value === "object" && value !== null;
						const collect = (tab) => {
							if (record(tab) && tab.type === "ftshare-kline:chart" && typeof tab.id === "string" && tab.id) ids.add(tab.id);
						};
						const pendingNodes = [state.bottomSplits];
						const seen = /* @__PURE__ */ new Set();
						while (pendingNodes.length) {
							const node = pendingNodes.pop();
							if (!record(node) || seen.has(node)) continue;
							seen.add(node);
							if (node.kind === "split" && Array.isArray(node.children)) pendingNodes.push(...[...node.children].reverse());
							else if (Array.isArray(node.tabs)) node.tabs.forEach(collect);
						}
						for (const id of ids) try {
							service.closeTab(id, { sessionId });
						} catch {}
					} catch {}
				});
			};
			let unsubscribe;
			try {
				unsubscribe = service.subscribeState(schedule);
			} catch {}
			schedule();
			return () => {
				stopped = true;
				try {
					unsubscribe?.();
				} catch {}
			};
		}
		//#endregion
		//#region src/client/default-tab.ts
		const defaultTabKey = (sessionId) => `dsh-kline:default-tab:v1:${sessionId}`;
		function installDefaultKlineTabs(service, storage) {
			if (!service.features?.includes("stateSubscription") || typeof service.getSnapshot !== "function" || typeof service.subscribeState !== "function" || typeof service.activateTab !== "function" || typeof service.isTabEnabled !== "function") return () => {};
			let stopped = false, pending = false;
			const handled = /* @__PURE__ */ new Set();
			try {
				storage ??= globalThis.localStorage;
			} catch {}
			const schedule = () => {
				if (stopped || pending) return;
				pending = true;
				queueMicrotask(() => {
					pending = false;
					if (stopped) return;
					try {
						const { sessionId, state } = service.getSnapshot();
						if (!sessionId || !state || handled.has(sessionId) || !service.isTabEnabled("ftshare-kline:chart")) return;
						const key = defaultTabKey(sessionId);
						try {
							if (storage?.getItem(key) === "1") {
								handled.add(sessionId);
								return;
							}
						} catch {}
						const nodes = [state.bottomSplits];
						const seen = /* @__PURE__ */ new Set();
						let exists = false, previous;
						while (nodes.length) {
							const value = nodes.pop();
							if (!value || typeof value !== "object" || seen.has(value)) continue;
							seen.add(value);
							const node = value;
							if (node.kind === "split" && Array.isArray(node.children)) nodes.push(...node.children);
							if (!Array.isArray(node.tabs)) continue;
							exists ||= node.tabs.some((tab) => tab?.type === KLINE_TAB_ID);
							if (node.id === state.activePane && node.tabs.some((tab) => tab?.id === node.active)) previous = node.active;
						}
						handled.add(sessionId);
						if (!exists) {
							service.openTab({ type: KLINE_TAB_ID }, { sessionId });
							if (previous && service.getSnapshot().sessionId === sessionId) service.activateTab(previous, { sessionId });
						}
						try {
							storage?.setItem(key, "1");
						} catch {}
					} catch {}
				});
			};
			let unsubscribe;
			try {
				unsubscribe = service.subscribeState(schedule);
			} catch {}
			schedule();
			return () => {
				stopped = true;
				try {
					unsubscribe?.();
				} catch {}
			};
		}
		//#endregion
		//#region src/client/BetterSidebarTab.tsx
		/** The chart itself, shared by every host tab: Better Sidebar and the native one. */
		function KlineTabContent({ sessions, conversationId, visible = true }) {
			const [liveReference, setLiveReference] = (0, react.useState)(() => liveChartFor(sessions, conversationId));
			const reference = useChartReference(sessions, conversationId, (0, react.useCallback)((reference) => {
				setLiveReference(reference);
			}, []));
			const selectedReference = liveReference ?? (reference?.recovery ? reference : void 0);
			const onIdentity = (0, react.useCallback)(() => {}, []);
			return selectedReference ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NativeKlineApp, {
				session: {
					ok: true,
					...selectedReference,
					published_at: selectedReference.order
				},
				conversationId: conversationId ?? "",
				ownerConversationId: conversationId,
				visible,
				onIdentity
			}, selectedReference.session) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(StandaloneKlineApp, {
				conversationId: standaloneWorkspaceScope(conversationId),
				ownerConversationId: conversationId,
				visible,
				onIdentity
			});
		}
		function AutoOpen({ service, sessions, conversationId }) {
			useChartReference(sessions, conversationId, (0, react.useCallback)((reference) => {
				if (readAutoOpen()) service.openTab({ type: KLINE_TAB_ID }, { sessionId: conversationId });
			}, [service, conversationId]));
			return null;
		}
		function KlineTabFrame({ service, sessions, scope, tab, visible }) {
			const interfaceState = (0, react.useContext)(InterfaceContext);
			const conversationId = (0, react.useSyncExternalStore)((listener) => service.subscribeState(listener), () => service.getSnapshot()).sessionId === scope.sessionId ? scope.sessionId : void 0;
			(0, react.useEffect)(() => migrateKlineTabTitle(service, tab, scope.sessionId), [
				service,
				tab.id,
				tab.title,
				scope.sessionId
			]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				"data-dsh-kline-tab": "",
				style: {
					width: "100%",
					height: "100%",
					minHeight: 0,
					overflow: "hidden"
				},
				children: visible && interfaceState.mode === "better-sidebar" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(KlineTabContent, {
					conversationId,
					sessions
				}, conversationId ?? "launcher") : visible && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					role: "status",
					style: { padding: 16 },
					children: "当前使用经典 K 线侧栏；如需在此处打开图表，请在经典侧栏右上角「UI」切换为原生 Tab。"
				})
			});
		}
		function BetterSidebarBridge({ service, sessions }) {
			const interfaceState = (0, react.useContext)(InterfaceContext);
			const activeConversation = currentConversationId((0, react.useSyncExternalStore)((listener) => sessions.list.subscribe(listener), () => sessions.list.getSnapshot()));
			const isNativeTabMode = interfaceState.mode === "better-sidebar";
			(0, react.useEffect)(() => {
				const dispose = service.registerTab({
					id: KLINE_TAB_ID,
					title: klineTabTitle(),
					order: 120,
					single: true,
					component: (props) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(InterfaceContext.Provider, {
						value: interfaceState,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(KlineTabFrame, {
							...props,
							service,
							sessions
						})
					})
				});
				const stopDefaults = isNativeTabMode ? installDefaultKlineTabs(service) : () => {};
				return () => {
					stopDefaults();
					dispose();
				};
			}, [
				service,
				sessions,
				interfaceState,
				isNativeTabMode
			]);
			return isNativeTabMode && activeConversation ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(AutoOpen, {
				service,
				sessions,
				conversationId: activeConversation
			}, activeConversation) : null;
		}
		//#endregion
		//#region src/client/native-sidebar-contract.ts
		/**
		* The static half of the native right-Sidebar integration.
		*
		* Kept free of JSX so the tests can import it directly: the registration itself
		* needs a host context, but what this plugin contributes — the tab kind, the
		* band it registers in, the chip title and the guide entry — is plain data.
		*/
		/**
		* Implementation identity of the tab type; also the key its body registers
		* under. The host only requires it to be unique across every registration, and
		* a package name is the natural value for a type shipped from another package.
		*/
		const NATIVE_TAB_ID = "@ftshare-lab/dsh-kline";
		/**
		* The type definition this plugin contributes.
		*
		* A page type (no address `patterns`) is opened by kind, which is what the
		* auto-open path does; the guide entry is how a person reaches the chart from
		* the host's own add-tab page. Both keep the product label separate from the
		* internal kind, exactly like the Better Sidebar title does.
		*
		* `keepMounted` matters for the chart: collapsing the right column or
		* switching tabs must not tear the chart down, because the view keeps its
		* own state (last instrument reference, zoom, drawings) that a remount loses.
		*/
		function nativeTabDefinition() {
			return {
				id: NATIVE_TAB_ID,
				kind: KLINE_TAB_ID,
				keepMounted: true,
				priority: "extension",
				title: () => klineTabTitle(),
				guide: [{
					id: NATIVE_TAB_ID,
					order: 120,
					title: () => klineTabTitle(),
					description: nativeTabDescription
				}]
			};
		}
		/** One line under the guide capsule: what picking it opens, in the host language. */
		function nativeTabDescription(locale = globalThis.navigator?.language ?? "") {
			return /^zh(?:-|$)/i.test(locale) ? "行情图表与关键点位分析" : "Market chart and key-level analysis";
		}
		//#endregion
		//#region src/client/native-sidebar-register.ts
		/**
		* The native right-Sidebar registration, without React and without a host
		* context: a pure function over the three host services, so the bootstrap
		* policy (both stages, their teardown order, the deferred body seat) is
		* testable with fakes.
		*
		* A DSH host that owns its right column publishes `sidebarRightTabs` (stage
		* one — what the tab type is) and a keyed `sidebar.right.pane.tab` seat
		* (stage two — the body), navigated by `sidebarRight`. A type without a body
		* makes the host draw "nothing can view this", so the two stages are one unit
		* and any failure backs the type out again.
		*/
		/** The seat a tab type's body registers under. */
		const BODY_SEAT = "sidebar.right.pane.tab";
		/**
		* Register the chart as a tab type of the host's right column.
		* @param host - the resolved host services.
		* @param options - the body, its props, and the availability callback.
		* @returns the registration, live until `dispose()`.
		*/
		function registerNativeTab(host, options) {
			const onChange = options.onChange ?? (() => {});
			let typeDispose;
			let seatDispose;
			let bodyDispose;
			let available = false;
			let disposed = false;
			/** One teardown step: a failing disposer must not block the rest of the rollback. */
			const runSafely = (dispose, what) => {
				if (dispose === void 0) return;
				try {
					dispose();
				} catch (error) {
					console.error(`[dsh-kline] native tab ${what} teardown failed:`, error);
				}
			};
			const settle = (next) => {
				if (available === next) return;
				available = next;
				try {
					onChange();
				} catch (error) {
					console.error("[dsh-kline] native tab change handler failed:", error);
				}
			};
			const closeBody = () => {
				const dispose = bodyDispose;
				bodyDispose = void 0;
				if (dispose !== void 0) runSafely(dispose, "body");
			};
			const release = () => {
				if (disposed) return;
				disposed = true;
				closeBody();
				runSafely(seatDispose, "body seat");
				seatDispose = void 0;
				runSafely(typeDispose, "type");
				typeDispose = void 0;
				settle(false);
			};
			const failed = () => ({
				available: () => false,
				open: () => {},
				dispose: () => {}
			});
			try {
				typeDispose = host.tabs.register(nativeTabDefinition());
			} catch (error) {
				console.error("[dsh-kline] native right sidebar tab type registration failed:", error);
				return failed();
			}
			const mountBody = () => {
				if (disposed) return () => {};
				let dispose;
				try {
					dispose = host.slots.register({
						name: BODY_SEAT,
						key: NATIVE_TAB_ID,
						...options.bodyProps === void 0 ? {} : { inject: options.bodyProps }
					}, options.body);
				} catch (error) {
					console.error("[dsh-kline] native right sidebar tab body registration failed:", error);
					queueMicrotask(release);
					return () => {};
				}
				let closed = false;
				bodyDispose = () => {
					if (closed) return;
					closed = true;
					runSafely(dispose, "body");
				};
				settle(true);
				return () => {
					closeBody();
					settle(false);
				};
			};
			try {
				seatDispose = host.slots.inject(BODY_SEAT, mountBody);
			} catch (error) {
				console.error("[dsh-kline] native right sidebar body seat failed:", error);
				release();
				return failed();
			}
			return {
				available: () => available && !disposed,
				open: () => {
					if (!available || disposed) return;
					try {
						host.navigation.openTab(KLINE_TAB_ID);
					} catch (error) {
						console.warn("[dsh-kline] could not open the native chart tab:", error);
					}
				},
				dispose: release
			};
		}
		//#endregion
		//#region src/client/native-sidebar.tsx
		/**
		* The chart as a tab of the host's own right column.
		*
		* The registration policy lives in `native-sidebar-register.ts`; this module
		* owns the two things that need React or the client context: the tab body and
		* the auto-open trigger. The body is the same chart the Better Sidebar tab
		* draws, mounted against the tab's own conversation.
		*/
		/**
		* One tab body: the chart of the tab's session.
		*
		* A registered tab can still be opened while the user chose Classic mode, or
		* remain mounted while the host changes Sessions. Only the active conversation
		* in Tab mode may publish a chart; otherwise show a harmless explanation.
		* When that conversation owns the tab, visibility is passed through so a
		* collapsed column does not discard the chart's viewport.
		*/
		function NativeKlineTabBody({ sessionId, sessions, useTabInfo }) {
			const visible = useTabInfo().tab.visible;
			const preference = (0, react.useMemo)(readDisplayMode, []);
			const mode = resolveDisplayMode(preference, true, (0, react.useSyncExternalStore)(subscribeHostOptions, readHostOptions));
			const activeConversation = (0, react.useSyncExternalStore)((0, react.useCallback)((listener) => sessions.list.subscribe(listener), [sessions]), () => currentConversationId(sessions.list.getSnapshot()));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(InterfaceContext.Provider, {
				value: {
					preference,
					mode,
					available: true
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					"data-dsh-kline-tab": "",
					style: {
						width: "100%",
						height: "100%",
						minHeight: 0,
						overflow: "hidden"
					},
					children: mode !== "better-sidebar" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						role: "status",
						style: { padding: 16 },
						children: "当前使用经典 K 线侧栏；请在图表右上角「UI」切换为 Tab 模式。 / Switch to Tab mode in the chart UI."
					}) : activeConversation !== sessionId ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						role: "status",
						style: { padding: 16 },
						children: "请先打开此 Tab 所属的对话。 / Open the conversation that owns this tab."
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(KlineTabContent, {
						sessions,
						conversationId: sessionId,
						visible
					}, sessionId)
				})
			});
		}
		/** Reveal the chart tab when an analysis result lands in the conversation on screen. */
		function NativeAutoOpen({ sessions, conversationId, bridge }) {
			useChartReference(sessions, conversationId, (0, react.useCallback)(() => {
				if (readAutoOpen()) bridge.open();
			}, [bridge]));
			return null;
		}
		/**
		* Auto-open lives in the tab's own session, exactly like the Better Sidebar
		* path; the router decides whether this path is the active interface.
		*/
		function NativeSidebarBridgeView({ bridge, sessions }) {
			const activeConversation = currentConversationId((0, react.useSyncExternalStore)((0, react.useCallback)((listener) => sessions.list.subscribe(listener), [sessions]), () => sessions.list.getSnapshot()));
			return activeConversation ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NativeAutoOpen, {
				bridge,
				sessions,
				conversationId: activeConversation
			}, activeConversation) : null;
		}
		/**
		* Register the chart tab into the host's native right Sidebar.
		*
		* Every host service is optional: a host without `sidebarRightTabs`,
		* `sidebarRight` or `slots` keeps `available() === false` and the plugin's
		* existing interfaces untouched.
		* @param ctx - the client context to register on.
		* @param onChange - called whenever availability changes, so the router repaints.
		* @returns the handle the router and the auto-open path share.
		*/
		function registerNativeSidebar(ctx, onChange) {
			let registration;
			const bridge = {
				available: () => registration?.available() ?? false,
				open: () => registration?.open()
			};
			ctx.inject([
				"sidebarRightTabs",
				"sidebarRight",
				"slots"
			], (scope) => {
				scope.effect(() => {
					const tabs = scope.get("sidebarRightTabs");
					const navigation = scope.get("sidebarRight");
					const slots = scope.get("slots");
					if (tabs === void 0 || navigation === void 0 || slots === void 0) return () => {};
					const next = registerNativeTab({
						tabs,
						navigation,
						slots
					}, {
						body: NativeKlineTabBody,
						bodyProps: (sessionId) => ({
							sessions: ctx.sessions,
							sessionId
						}),
						onChange
					});
					registration = next;
					onChange();
					return () => {
						registration = void 0;
						next.dispose();
						onChange();
					};
				}, "dsh-kline: native right sidebar tab");
			});
			return bridge;
		}
		//#endregion
		//#region src/client/host-panels.ts
		/** Coordinate caller lifetimes independently of the current slot-service lifetime. */
		function createPanelMountRegistry() {
			const requests = /* @__PURE__ */ new Map();
			let current;
			const disconnect = (connection) => {
				if (current === connection) current = void 0;
				const disposers = [...connection.mounted.values()];
				connection.mounted.clear();
				const errors = [];
				for (const dispose of disposers) try {
					dispose();
				} catch (error) {
					errors.push(error);
				}
				if (errors.length) throw new AggregateError(errors, "Could not release host chart panels");
			};
			return {
				mount(seat, options) {
					const chrome = options?.chrome ?? "chart-search";
					let request = requests.get(seat);
					if (request && request.chrome !== chrome) throw new Error(`Chart panel "${seat}" is already mounted with different chrome`);
					if (!request) {
						request = {
							chrome,
							users: 0
						};
						requests.set(seat, request);
						try {
							if (current) current.mounted.set(seat, current.service.mount(seat, { chrome }));
						} catch (error) {
							requests.delete(seat);
							throw error;
						}
					}
					const lease = request;
					lease.users += 1;
					let released = false;
					return () => {
						if (released) return;
						released = true;
						if (--lease.users > 0 || requests.get(seat) !== lease) return;
						requests.delete(seat);
						const dispose = current?.mounted.get(seat);
						current?.mounted.delete(seat);
						dispose?.();
					};
				},
				connect(service) {
					if (current) disconnect(current);
					const connection = {
						service,
						mounted: /* @__PURE__ */ new Map()
					};
					current = connection;
					try {
						for (const [seat, request] of requests) connection.mounted.set(seat, service.mount(seat, { chrome: request.chrome }));
					} catch (error) {
						try {
							disconnect(connection);
						} catch (cleanupError) {
							throw new AggregateError([error, cleanupError], "Could not attach host chart panels");
						}
						throw error;
					}
					return () => disconnect(connection);
				}
			};
		}
		/**
		* Turn slot services plus a body factory into the `klinePanels` service.
		* @param host - the host services a mount registers into.
		* @param body - the component body for one seat (one per mounted seat).
		* @returns the service a host calls; nothing is registered until it calls.
		*/
		function createPanelMounts(host, body) {
			return { mount(seat, options) {
				const dispose = host.slots.inject(seat, () => host.slots.register({ name: seat }, body(seat, options?.chrome)));
				let released = false;
				return () => {
					if (released) return;
					released = true;
					dispose?.();
				};
			} };
		}
		//#endregion
		//#region src/client/PanelHost.tsx
		/**
		* The chart as a host panel body.
		*
		* The host declares a slot, renders it with `{ symbol, name, onIdentity }` and
		* asks the chart to fill it through `klinePanels.mount(seat)`. The body is the
		* same chart the sidebar and the tab draw, only bounded and without the
		* workspace chrome that belongs to the sidebar.
		*/
		function KlinePanelHost({ seat, chrome = "chart-search", symbol, name, onIdentity }) {
			const identity = (0, react.useRef)(onIdentity);
			identity.current = onIdentity;
			const publishIdentity = (0, react.useCallback)((nextSymbol, nextName) => {
				identity.current?.(nextSymbol, nextName);
			}, []);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				"data-symbol": symbol ?? "",
				style: {
					width: "100%",
					height: "100%",
					minHeight: 360
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(StandaloneKlineApp, {
					conversationId: "host-panel:" + seat,
					embedded: true,
					chrome,
					symbol,
					name,
					onIdentity: publishIdentity
				})
			});
		}
		/**
		* Register the optional host panel contract.
		*
		* The `klinePanels` service exists for every host, but it registers nothing
		* until a host mounts a seat: without a caller no slot is injected, so a host
		* that does not know this contract sees the plugin exactly as before. Mounts
		* requested before the `slots` service settles are applied once it does.
		* @param ctx - the client context to register on.
		*/
		function registerPanelHosts(ctx) {
			const panels = createPanelMountRegistry();
			const panelBody = (seat, chrome) => (props) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(KlinePanelHost, {
				seat,
				chrome,
				...props
			});
			ctx.inject(["slots"], (scoped) => {
				scoped.effect(() => {
					const slots = scoped.get("slots");
					if (slots === void 0) return () => {};
					return panels.connect(createPanelMounts({ slots }, panelBody));
				}, "dsh-kline: host panels");
			});
			ctx.provide("klinePanels", { mount: panels.mount });
		}
		//#endregion
		//#region src/client/index.tsx
		const inject = ["sessions"];
		function apply(ctx) {
			let service;
			const listeners = /* @__PURE__ */ new Set();
			const emit = () => listeners.forEach((listener) => listener());
			const subscribe = (listener) => {
				listeners.add(listener);
				return () => {
					listeners.delete(listener);
				};
			};
			const subscribeSessions = (listener) => ctx.sessions.list.subscribe(listener);
			const preference = readDisplayMode();
			captureOnboarding();
			const native = registerNativeSidebar(ctx, emit);
			ctx.inject(["klineHost"], (scoped) => {
				scoped.effect(() => {
					setHostOptions(scoped.get("klineHost"));
					return () => setHostOptions(void 0);
				}, "dsh-kline: host options");
			});
			function Router() {
				const sidebar = (0, react.useSyncExternalStore)(subscribe, () => service);
				const nativeTab = (0, react.useSyncExternalStore)(subscribe, () => native.available());
				const host = (0, react.useSyncExternalStore)(subscribeHostOptions, readHostOptions);
				const conversation = (0, react.useSyncExternalStore)(subscribeSessions, () => currentConversationId(ctx.sessions.list.getSnapshot()));
				const available = nativeTab || isSidebarUsable(sidebar);
				const mode = resolveDisplayMode(preference, available, host);
				const drawClassicLauncher = shouldDrawClassicLauncher(host, mode, conversation !== void 0);
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(InterfaceContext.Provider, {
					value: {
						preference,
						mode,
						available
					},
					children: [
						nativeTab && mode === "better-sidebar" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NativeSidebarBridgeView, {
							bridge: native,
							sessions: ctx.sessions
						}),
						!nativeTab && sidebar && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(BetterSidebarBridge, {
							service: sidebar,
							sessions: ctx.sessions
						}),
						nativeTab && sidebar && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RetireBetterSidebarTabs, { service: sidebar }),
						drawClassicLauncher && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ClassicShell, { sessions: ctx.sessions })
					]
				});
			}
			ctx.effect(() => {
				const host = document.createElement("div");
				host.dataset.dshKlineRouter = "";
				document.body.appendChild(host);
				const root = (0, react_dom_client.createRoot)(host);
				root.render(/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Router, {}));
				return () => {
					root.unmount();
					host.remove();
					listeners.clear();
				};
			}, "dsh-kline: interface router");
			ctx.inject(["betterSidebar"], (scoped) => {
				scoped.effect(() => {
					service = scoped.get("betterSidebar");
					emit();
					return () => {
						service = void 0;
						emit();
					};
				}, "dsh-kline: optional sidebar");
			});
			registerPanelHosts(ctx);
		}
		/**
		* Remove the tabs this plugin saved into Better Sidebar's workbench once the
		* native tab takes the same kind over. Better Sidebar draws a saved tab of an
		* unregistered type as "plugin not loaded", so an upgrade would otherwise
		* leave a broken-looking tab behind.
		*/
		function RetireBetterSidebarTabs({ service }) {
			(0, react.useEffect)(() => cleanClassicTabs(service), [service]);
			return null;
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map