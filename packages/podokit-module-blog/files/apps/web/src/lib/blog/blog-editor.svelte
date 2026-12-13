<script lang="ts">
  import ImagePlus from "@lucide/svelte/icons/image-plus";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Input } from "#lib/components/ui/input/index.js";
  import { Label } from "#lib/components/ui/label/index.js";
  import { Switch } from "#lib/components/ui/switch/index.js";
  import * as Tabs from "#lib/components/ui/tabs/index.js";
  import { Textarea } from "#lib/components/ui/textarea/index.js";
  import BlogProse from "./blog-prose.svelte";
  import * as blogClient from "./blog-client";
  import type { BlogDraft, BlogEditorLabels } from "./types";
  import { tick } from "svelte";

  interface Props {
    value: BlogDraft;
    labels: BlogEditorLabels;
    submitting?: boolean;
    onsubmit: (draft: BlogDraft) => void | Promise<void>;
    oncancel?: () => void;
  }

  let {
    value = $bindable(),
    labels,
    submitting = false,
    onsubmit,
    oncancel,
  }: Props = $props();
  let editorTab = $state("write");
  let bodyRef = $state<HTMLTextAreaElement | null>(null);
  let imageInputRef = $state<HTMLInputElement | null>(null);
  let coverInputRef = $state<HTMLInputElement | null>(null);
  let uploadingImage = $state(false);
  let uploadingCover = $state(false);
  let imageError = $state("");
  let coverError = $state("");

  function updateTags(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    value.tags = input.value.split(",").map((tag) => tag.trim()).filter(Boolean);
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    await onsubmit(value);
  }

  function imageAlt(file: File): string {
    return file.name
      .replace(/\.[^.]+$/, "")
      .replaceAll("\\", " ")
      .replaceAll("[", " ")
      .replaceAll("]", " ")
      .replace(/\s+/g, " ")
      .trim() || "Image";
  }

  async function insertImage(file: File, url: string): Promise<void> {
    const start = bodyRef?.selectionStart ?? value.body.length;
    const end = bodyRef?.selectionEnd ?? start;
    const before = value.body.slice(0, start);
    const after = value.body.slice(end);
    const leading = before.length === 0 || before.endsWith("\n\n")
      ? ""
      : before.endsWith("\n") ? "\n" : "\n\n";
    const trailing = after.length === 0 || after.startsWith("\n\n")
      ? ""
      : after.startsWith("\n") ? "\n" : "\n\n";
    const markdown = `![${imageAlt(file)}](${url})`;
    value.body = `${before}${leading}${markdown}${trailing}${after}`;
    const cursor = before.length + leading.length + markdown.length;
    await tick();
    bodyRef?.focus();
    bodyRef?.setSelectionRange(cursor, cursor);
  }

  async function uploadImage(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    uploadingImage = true;
    imageError = "";
    try {
      const uploaded = await blogClient.uploadImage(file);
      await insertImage(file, uploaded.url);
    } catch {
      imageError = labels.imageUploadFailed;
    } finally {
      uploadingImage = false;
      input.value = "";
    }
  }

  async function uploadCover(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    uploadingCover = true;
    coverError = "";
    try {
      const uploaded = await blogClient.uploadImage(file);
      value.coverImage = uploaded.url;
    } catch {
      coverError = labels.imageUploadFailed;
    } finally {
      uploadingCover = false;
      input.value = "";
    }
  }
</script>

<form class="space-y-6" onsubmit={submit}>
  <div class="grid gap-5 sm:grid-cols-2">
    <div class="space-y-2 sm:col-span-2">
      <Label for="blog-title">{labels.title}</Label>
      <Input id="blog-title" bind:value={value.title} required maxlength={300} />
    </div>
    <div class="space-y-2">
      <Label for="blog-slug">{labels.slug}</Label>
      <Input id="blog-slug" bind:value={value.slug} maxlength={300} />
    </div>
    <div class="space-y-2">
      <Label for="blog-tags">{labels.tags}</Label>
      <Input id="blog-tags" value={value.tags.join(", ")} oninput={updateTags} />
    </div>
    <div class="space-y-2 sm:col-span-2">
      <Label for="blog-excerpt">{labels.excerpt}</Label>
      <Textarea id="blog-excerpt" bind:value={value.excerpt} maxlength={1000} class="min-h-20" />
    </div>
    <div class="space-y-2 sm:col-span-2">
      <Label for="blog-cover">{labels.coverImage}</Label>
      <Input id="blog-cover" type="text" bind:value={value.coverImage} maxlength={1000} />
      <!-- Plain hidden file inputs: shadcn's file Input adds `w-full`, which
           outweighs `sr-only` and makes the page scroll sideways. -->
      <input
        id="blog-cover-file"
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
        class="sr-only"
        bind:this={coverInputRef}
        onchange={uploadCover}
      />
      <div class="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={uploadingCover}
          onclick={() => coverInputRef?.click()}
        >
          <ImagePlus class="size-4" aria-hidden="true" />
          {uploadingCover ? labels.uploadingImage : labels.uploadCover}
        </Button>
        {#if value.coverImage}
          <Button type="button" size="sm" variant="ghost" onclick={() => (value.coverImage = "")}>
            {labels.removeCover}
          </Button>
        {/if}
      </div>
      {#if coverError}
        <p class="text-status-danger text-sm" role="alert">{coverError}</p>
      {/if}
      {#if value.coverImage}
        <img
          src={value.coverImage}
          alt={value.title || labels.coverImage}
          class="max-h-64 w-full rounded-lg border object-cover"
        />
      {/if}
    </div>
    <div class="flex items-center justify-between gap-4 rounded-lg border p-4 sm:col-span-2">
      <div class="space-y-1">
        <Label for="blog-visibility">{labels.showPost}</Label>
        <p class="text-muted-foreground text-sm">{labels.showPostHelp}</p>
      </div>
      <Switch
        id="blog-visibility"
        aria-label={labels.showPost}
        checked={value.status === "published"}
        onCheckedChange={(checked) => (value.status = checked === true ? "published" : "draft")}
      />
    </div>
  </div>

  <div class="space-y-2">
    <Label for="blog-body">{labels.body}</Label>
    <Tabs.Root value={editorTab} onValueChange={(value) => (editorTab = value)}>
      <Tabs.List>
        <Tabs.Trigger value="write">{labels.write}</Tabs.Trigger>
        <Tabs.Trigger value="preview">{labels.preview}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="write" class="mt-3">
        <div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <input
            id="blog-image"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
            class="sr-only"
            bind:this={imageInputRef}
            onchange={uploadImage}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={uploadingImage}
            onclick={() => imageInputRef?.click()}
          >
            <ImagePlus class="size-4" aria-hidden="true" />
            {uploadingImage ? labels.uploadingImage : labels.addImage}
          </Button>
          <p class="text-muted-foreground text-xs">{labels.imageHelp}</p>
        </div>
        {#if imageError}
          <p class="text-destructive mb-2 text-sm" role="alert">{imageError}</p>
        {/if}
        <Textarea
          id="blog-body"
          bind:ref={bodyRef}
          bind:value={value.body}
          required
          maxlength={200000}
          class="min-h-96 font-mono"
        />
      </Tabs.Content>
      <Tabs.Content value="preview" data-blog-preview class="mt-3 min-h-96 rounded-lg border p-5">
        <BlogProse markdown={value.body} title={value.title} />
      </Tabs.Content>
    </Tabs.Root>
  </div>

  <div class="flex justify-end gap-2">
    {#if oncancel}
      <Button type="button" variant="outline" onclick={oncancel}>{labels.cancel}</Button>
    {/if}
    <Button type="submit" disabled={submitting}>{labels.save}</Button>
  </div>
</form>
