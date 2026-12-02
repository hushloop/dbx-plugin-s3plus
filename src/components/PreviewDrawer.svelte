<script>
  import { marked } from "marked";
  import { Check, ChevronLeft, ChevronRight, Copy, Download, History, Link2, Pencil, Trash2 } from "@lucide/svelte";
  import { Button } from "../lib/components/ui/button/index.js";
  import * as Sheet from "../lib/components/ui/sheet/index.js";
  import { formatObjectModified, formatObjectSize } from "../lib/object-metadata.js";
  import { displayUri } from "../lib/path-navigation.js";

  let { selected = null, preview, metadata = null, text, readOnly = false, hasPrev = false, hasNext = false, quickCopy = null, copyState = null, onNavigate, onQuickCopy, onCopyValue, onRename, onDelete, onDownload, onShare, onVersions, onSheetChange } = $props();
  const allowedMarkdownTags = new Set(["A", "BLOCKQUOTE", "BR", "CODE", "EM", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "LI", "OL", "P", "PRE", "STRONG", "TABLE", "TBODY", "TD", "TH", "THEAD", "TR", "UL"]);
  const displayCell = (value) => value === null || value === undefined ? "" : String(value);
  const mediaPreview = $derived(["image", "video", "audio"].includes(preview.kind));

  // The listing already carries size/type/modified; the HEAD metadata fills in
  // the ETag and refreshes the rest when it lands.
  const detailSize = $derived(selected?.kind === "file" ? metadata?.size ?? selected.size : undefined);
  const detailType = $derived(metadata?.contentType || selected?.contentType || "");
  const detailModified = $derived(metadata?.lastModified || selected?.modifiedAt || "");
  const detailEtag = $derived(metadata?.etag || "");
  // The muted line under the drawer title carries the essentials (Finder-style);
  // full rows live in the metadata list below the preview.
  const headerSummary = $derived.by(() => {
    const parts = [preview.type];
    if (selected?.kind === "file" && Number.isFinite(detailSize)) parts.push(formatObjectSize(detailSize, text.locale));
    if (selected?.kind === "file" && detailModified) parts.push(formatObjectModified(detailModified, text.locale));
    if (preview.truncated) parts.push(text.truncated);
    return parts.filter(Boolean).join(" · ");
  });
  // Same semantics as the copy-path dialog: absolute key plus the key with the
  // bucket prefix stripped.
  const absolutePath = $derived(selected ? displayUri(selected.uri) : "");
  const relativePath = $derived(absolutePath.replace(/^s3:\/\/[^/]+\//, "").replace(/\/+$/, ""));

  const copyDone = (key) => copyState?.key === key && copyState.blocked === false;

  function safeMarkdown(value) {
    const documentFragment = new DOMParser().parseFromString(marked.parse(value), "text/html");
    for (const element of [...documentFragment.body.querySelectorAll("*")]) {
      if (!allowedMarkdownTags.has(element.tagName)) {
        element.replaceWith(documentFragment.createTextNode(element.textContent || ""));
        continue;
      }
      for (const attribute of [...element.attributes]) {
        if (element.tagName === "A" && attribute.name === "href" && /^(?:https?:|mailto:|#|\/(?!\/)|\.\.?\/)/i.test(attribute.value)) continue;
        element.removeAttribute(attribute.name);
      }
    }
    return documentFragment.body.innerHTML;
  }
</script>

<Sheet.Content>
  <Sheet.Header>
    <Sheet.Title>{text.details}</Sheet.Title>
    <Sheet.Description>{headerSummary}</Sheet.Description>
  </Sheet.Header>
  {#if !selected}<div class="drawer-empty">{text.noSelection}</div>
  {:else}
    <div class="drawer-body">
      <div class="drawer-preview" class:media={mediaPreview} class:plain={["markdown", "text", "spreadsheet"].includes(preview.kind)}>
        {#if selected.kind === "file"}
          <Button variant="outline" size="icon-sm" class="drawer-arrow left" disabled={!hasPrev} aria-label={text.prevObject} title={text.prevObject} onclick={() => onNavigate?.(-1)}><ChevronLeft size={14} /></Button>
          <Button variant="outline" size="icon-sm" class="drawer-arrow right" disabled={!hasNext} aria-label={text.nextObject} title={text.nextObject} onclick={() => onNavigate?.(1)}><ChevronRight size={14} /></Button>
        {/if}
        {#if preview.kind === "loading"}<div class="drawer-empty loading-state"><span class="spinner" aria-hidden="true"></span>{text.loading}</div>
        {:else if preview.kind === "error"}<div class="drawer-error">{text.error}: {preview.value}</div>
        {:else if preview.kind === "empty"}<div class="drawer-empty">{text.folder}</div>
        {:else if preview.kind === "image"}<img src={preview.value} alt={selected.name} />
        {:else if preview.kind === "video"}<video src={preview.value} controls><track kind="captions" /></video>
        {:else if preview.kind === "audio"}<audio src={preview.value} controls></audio>
        {:else if preview.kind === "markdown"}<article class="markdown">{@html safeMarkdown(preview.value)}</article>
        {:else if preview.kind === "spreadsheet"}
          {#if preview.sheets.length}
            <div class="sheet-tabs" role="tablist" aria-label={text.sheet}>
              {#each preview.sheets as sheet, sheetIndex}
                <button class:active={preview.sheetIndex === sheetIndex} class="sheet-tab" role="tab" aria-selected={preview.sheetIndex === sheetIndex} onclick={() => onSheetChange?.({ ...preview, sheetIndex })}>{sheet.name}</button>
              {/each}
            </div>
            {#each preview.sheets as sheet, sheetIndex}
              {#if preview.sheetIndex === sheetIndex}
                <div class="sheet-scroll">
                  <table class="sheet-table">
                    <tbody>
                      {#each sheet.rows as row, rowIndex}
                        <tr>
                          {#each row as cell, columnIndex}
                            {#if rowIndex === 0}<th>{displayCell(cell)}</th>{:else}<td>{displayCell(cell)}</td>{/if}
                          {/each}
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            {/each}
          {:else}<div class="drawer-empty">{text.noSheets}</div>{/if}
        {:else if preview.kind === "text"}<pre>{preview.value}</pre>
        {:else}<div class="drawer-empty">{preview.message || text.binary}</div>{/if}
      </div>
      <dl class="drawer-meta">
        <div>
          <dt>{text.fileName}</dt>
          <dd class="drawer-copy-value" title={selected.name}>{selected.name}</dd>
          <button type="button" class="copy-chip" title={text.copyName} onclick={() => onCopyValue?.("name", selected.name)}>{#if copyDone("name")}<Check size={12} />{:else}<Copy size={12} />{/if}{copyDone("name") ? text.copiedName : text.copyLabel}</button>
        </div>
        <div>
          <dt>{text.path}</dt>
          <dd class="drawer-copy-value" title={absolutePath}>{relativePath || absolutePath}</dd>
          <button type="button" class="copy-chip" title={text.copyPath} onclick={() => onCopyValue?.("path", relativePath)}>{#if copyDone("path")}<Check size={12} />{:else}<Copy size={12} />{/if}{copyDone("path") ? text.copiedPath : text.copyLabel}</button>
        </div>
        <div>
          <dt>{text.size}</dt>
          <dd title={Number.isFinite(detailSize) ? `${detailSize.toLocaleString(text.locale)} B` : ""}>{Number.isFinite(detailSize) ? formatObjectSize(detailSize, text.locale) : "—"}</dd>
        </div>
        <div>
          <dt>{text.type}</dt>
          <dd class="drawer-mono" title={detailType}>{detailType || "—"}</dd>
        </div>
        <div>
          <dt>{text.modified}</dt>
          <dd title={text.modifiedHint}>{detailModified ? formatObjectModified(detailModified, text.locale) : "—"}</dd>
        </div>
        {#if detailEtag}
          <div>
            <dt>ETag</dt>
            <dd class="drawer-mono drawer-copy-value" title={detailEtag}>{detailEtag}</dd>
            <button type="button" class="copy-chip" title={text.copyEtag} onclick={() => onCopyValue?.("etag", detailEtag)}>{#if copyDone("etag")}<Check size={12} />{:else}<Copy size={12} />{/if}{copyDone("etag") ? text.copiedEtag : text.copyLabel}</button>
          </div>
        {/if}
      </dl>
      {#if quickCopy?.error}<div class="drawer-error drawer-note">{quickCopy.error}</div>{/if}
      {#if copyState?.blocked}<div class="drawer-hint drawer-note">{text.copyBlocked}</div>{/if}
    </div>
    <Sheet.Footer>
      <div class="drawer-footer">
        {#if selected.kind === "file"}
          <Button variant="outline" size="sm" disabled={quickCopy?.loading} title={text.shareExpiresDay} onclick={() => onQuickCopy?.()}>
            {#if quickCopy?.copied}<Check size={14} />{:else}<Link2 size={14} />{/if}
            {quickCopy?.copied ? text.copied : text.copy}
          </Button>
        {/if}
        {#if selected.kind !== "directory" && selected.kind !== "bucket"}<Button variant="ghost" size="sm" onclick={() => onDownload?.(selected)}><Download size={13} />{text.download}</Button><Button variant="ghost" size="sm" onclick={() => onShare?.(selected)}><Link2 size={13} />{text.share}</Button>{/if}
        {#if selected.kind === "file"}<Button variant="ghost" size="sm" title={text.versions} onclick={() => onVersions?.(selected)}><History size={13} />{text.versions}</Button>{/if}
        {#if selected.kind !== "bucket" && !readOnly}<Button variant="ghost" size="sm" onclick={() => onRename?.(selected)}><Pencil size={13} />{text.rename}</Button>{/if}
        {#if selected.kind !== "bucket" && !readOnly}<Button variant="destructive" size="sm" onclick={() => onDelete?.(selected)}><Trash2 size={13} />{text.delete}</Button>{/if}
      </div>
    </Sheet.Footer>
  {/if}
</Sheet.Content>

<style>
  .drawer-body { min-height: 0; flex: 1 1 auto; overflow-y: auto; }
  .drawer-preview { position: relative; display: grid; min-height: 220px; place-items: center; padding: 16px; }
  .drawer-preview.media { min-height: 240px; background: color-mix(in srgb, CanvasText 4%, transparent); }
  .drawer-preview.plain { display: block; min-height: 0; place-items: initial; }
  .drawer-preview img { display: block; max-width: 100%; max-height: 45vh; margin: auto; object-fit: contain; }
  .drawer-preview video { display: block; width: 100%; max-height: 45vh; margin: auto; }
  .drawer-preview audio { width: 100%; margin-top: 24px; }
  .drawer-preview pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.6 ui-monospace, monospace; }
  /* The arrows are buttons of a child component, so parent-scope selectors
     cannot match them directly; anchor them to this local container. */
  .drawer-preview :global(.drawer-arrow) { position: absolute; top: 50%; z-index: 1; transform: translateY(-50%); }
  .drawer-preview :global(.drawer-arrow.left) { left: 10px; }
  .drawer-preview :global(.drawer-arrow.right) { right: 10px; }
  .drawer-meta { display: grid; gap: 0; margin: 0; padding: 2px 16px 8px; font-size: 12px; }
  .drawer-meta > div { display: grid; grid-template-columns: 88px minmax(0, 1fr) auto; gap: 10px; align-items: baseline; padding: 9px 0; border-bottom: 1px solid color-mix(in srgb, CanvasText 8%, transparent); }
  .drawer-meta dt { color: color-mix(in srgb, CanvasText 55%, transparent); }
  .drawer-meta dd { margin: 0; min-width: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
  .drawer-copy-value { user-select: text; }
  .drawer-mono { font-family: ui-monospace, monospace; font-size: 11px; }
  .copy-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; color: var(--color-muted-foreground, color-mix(in srgb, CanvasText 55%, transparent)); border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); border-radius: 999px; background: transparent; font: inherit; font-size: 11px; white-space: nowrap; cursor: pointer; }
  .copy-chip:hover { color: var(--color-foreground, CanvasText); border-color: var(--color-primary, #6d5dfc); }
  .drawer-note { margin: 0 16px 10px; }
  .drawer-error { margin: 8px 0; padding: 10px; border: 1px solid #d44a4a66; border-radius: 8px; color: #d44a4a; font-size: 12px; }
  .drawer-hint { color: var(--color-muted-foreground, color-mix(in srgb, CanvasText 55%, transparent)); font-size: 12px; }
  .drawer-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .markdown { line-height: 1.6; }.markdown :global(pre) { overflow: auto; padding: 10px; border-radius: 8px; background: color-mix(in srgb, CanvasText 8%, transparent); }
  .sheet-tabs { display: flex; gap: 4px; overflow-x: auto; margin-bottom: 10px; }.sheet-tab { flex: 0 0 auto; padding: 6px 9px; color: inherit; border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); background: color-mix(in srgb, CanvasText 4%, transparent); font: inherit; font-size: 12px; cursor: pointer; }.sheet-tab.active { color: white; border-color: #6d5dfc; background: #6d5dfc; }
  .sheet-scroll { overflow: auto; border: 1px solid color-mix(in srgb, CanvasText 12%, transparent); border-radius: 8px; }.sheet-table { min-width: 100%; border-collapse: collapse; font-size: 12px; white-space: nowrap; }.sheet-table th, .sheet-table td { padding: 6px 9px; border-right: 1px solid color-mix(in srgb, CanvasText 10%, transparent); border-bottom: 1px solid color-mix(in srgb, CanvasText 10%, transparent); text-align: left; }.sheet-table th { position: sticky; top: 0; color: inherit; background: color-mix(in srgb, CanvasText 8%, Canvas); }
  .drawer-empty { display: grid; min-height: 100%; place-items: center; padding: 24px; color: color-mix(in srgb, CanvasText 55%, transparent); font-size: 13px; text-align: center; }.loading-state { display: flex; flex-direction: row; align-items: center; justify-content: center; gap: 8px; }.spinner { width: 14px; height: 14px; flex: 0 0 14px; border: 2px solid color-mix(in srgb, currentColor 24%, transparent); border-top-color: currentColor; border-radius: 50%; animation: spin .7s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
  .drawer-empty, .drawer-hint { color: var(--color-muted-foreground, var(--color-foreground, CanvasText)); }
  .drawer-preview.media, .sheet-scroll { border-color: var(--color-border, color-mix(in srgb, CanvasText 12%, transparent)); }
  .drawer-meta > div { border-color: var(--color-border, color-mix(in srgb, CanvasText 10%, transparent)); }
  .drawer-meta dt { color: var(--color-muted-foreground, var(--color-foreground, CanvasText)); }
  .copy-chip { border-color: var(--color-border, color-mix(in srgb, CanvasText 14%, transparent)); }
  .sheet-tab { border-color: var(--color-border, color-mix(in srgb, CanvasText 14%, transparent)); background: color-mix(in srgb, var(--color-foreground, CanvasText) 4%, transparent); }.sheet-tab.active { border-color: var(--color-primary, #3370ff); background: var(--color-primary, #3370ff); }.sheet-table th, .sheet-table td { border-color: var(--color-border, color-mix(in srgb, CanvasText 10%, transparent)); }.sheet-table th { background: var(--color-muted, color-mix(in srgb, CanvasText 8%, Canvas)); }
</style>
