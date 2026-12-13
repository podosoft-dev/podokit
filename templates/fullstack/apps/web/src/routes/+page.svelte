<script lang="ts">
  import LabelIcon from "#lib/components/label-icon.svelte";
  import ActivityIcon from "@lucide/svelte/icons/activity";
  import { Button } from "#lib/components/ui/button/index.js";
  import * as Card from "#lib/components/ui/card/index.js";
  import { api } from "#lib/api.js";
  import { ApiError } from "@podosoft/podokit-api-client";
  // podokit:begin:landing-imports
  // podokit:end:landing-imports

  type Health = { status: string } | { error: string };

  let health = $state<Health | null>(null);

  async function check(): Promise<void> {
    try {
      health = await api.get<{ status: string }>("/health");
    } catch (err) {
      health = { error: err instanceof ApiError ? `${err.code} (${err.statusCode})` : "Request failed" };
    }
  }
</script>

<!-- podokit:begin:landing-actions -->
<!-- podokit:end:landing-actions -->

<main class="mx-auto flex min-h-full max-w-2xl flex-col gap-6 p-8">
  <div>
    <h1 class="text-xl font-semibold">{{projectName}}</h1>
    <p class="text-muted-foreground text-sm">Your PodoKit application is ready.</p>
  </div>

  <Card.Root>
    <Card.Header>
      <Card.Title class="flex items-center gap-2"><LabelIcon icon={ActivityIcon} size="section" />API health</Card.Title>
      <Card.Description>Verify that the application service is available.</Card.Description>
    </Card.Header>
    <Card.Content class="flex flex-col gap-4">
      <Button class="w-fit" onclick={check}>Check API health</Button>
      {#if health}
        <pre class="bg-muted rounded-md p-4 text-sm">{JSON.stringify(health, null, 2)}</pre>
      {/if}
    </Card.Content>
  </Card.Root>
</main>
