<script lang="ts">
	import { Dialog as DialogPrimitive } from "bits-ui";
	import XIcon from "@lucide/svelte/icons/x";
	import { Button } from "src/lib/components/ui/button/index.js";
	import { cn, type WithoutChildrenOrChild } from "src/lib/utils.js";
	import * as Dialog from "../dialog/index.js";
	import DialogPortal from "../dialog/dialog-portal.svelte";
	import type { Snippet } from "svelte";
	import type { ComponentProps } from "svelte";

	let {
		ref = $bindable(null),
		class: className,
		portalProps,
		children,
		showCloseButton = true,
		...restProps
	}: WithoutChildrenOrChild<DialogPrimitive.ContentProps> & {
		portalProps?: WithoutChildrenOrChild<ComponentProps<typeof DialogPortal>>;
		children: Snippet;
		showCloseButton?: boolean;
	} = $props();
</script>

<DialogPortal {...portalProps}>
	<Dialog.Overlay />
	<!-- Same fixed-shell scheme as dialog-content: the overlay lives outside the
	     shell so clicks outside the sheet reach it and dismiss via onOpenChange,
	     and the anchored content keeps its natural height on engines that do not
	     know height: fit-content (older WebKit). -->
	<div class="fixed top-0 right-0 bottom-0 left-0 z-50 pointer-events-none">
		<DialogPrimitive.Content
			bind:ref
			data-slot="sheet-content"
			class={cn(
				"bg-popover text-popover-foreground data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:slide-out-to-right data-open:slide-in-from-right duration-200 pointer-events-auto absolute top-0 right-0 bottom-0 flex flex-col overflow-hidden ring-foreground/10 text-sm ring-1 outline-none w-[min(600px,92vw)]",
				className
			)}
			{...restProps}
		>
			{@render children?.()}
			{#if showCloseButton}
				<DialogPrimitive.Close data-slot="sheet-close">
					{#snippet child({ props })}
						<Button variant="ghost" class="absolute top-2 right-2 z-10" size="icon-sm" {...props}>
							<XIcon />
							<span class="sr-only">Close</span>
						</Button>
					{/snippet}
				</DialogPrimitive.Close>
			{/if}
		</DialogPrimitive.Content>
	</div>
</DialogPortal>
