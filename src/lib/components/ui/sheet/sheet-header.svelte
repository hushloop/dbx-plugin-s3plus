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
	data-slot="sheet-header"
	class={cn("flex flex-col gap-1.5 border-b p-4 pr-12", className)}
	{...restProps}
>
	{@render children?.()}
</div>
