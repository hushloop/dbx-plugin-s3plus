<script lang="ts">
	import { cn, type WithElementRef } from "src/lib/utils.js";
	import type { HTMLAttributes } from "svelte/elements";

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>> = $props();
</script>

<div
	bind:this={ref}
	data-slot="sheet-footer"
	class={cn("flex justify-end gap-2 border-t p-4", className)}
	{...restProps}
>
	{@render children?.()}
</div>
