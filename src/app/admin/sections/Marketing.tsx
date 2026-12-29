"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  FileButton,
  Group,
  Loader,
  Modal,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { IconBrandInstagram, IconCalendar, IconMovie, IconPlus, IconSparkles, IconTrash, IconUpload } from "@tabler/icons-react";
import { fullCaption, MAX_CAPTION, MAX_HASHTAGS, MAX_SCENES, MAX_VIDEO_MB, type Idea, type IdeaContent, type IdeaStatus, type Scene } from "@/lib/marketing/rules";
import type { MarketingSetup } from "@/lib/marketing/media";
import { api, notifyError, notifyOk } from "../lib/api";

const ENDPOINT = "/api/admin/marketing";

const TABS: Array<{ value: string; label: string; statuses: IdeaStatus[]; empty: string }> = [
  { value: "ideas", label: "Ideas", statuses: ["idea"], empty: "No hay ideas nuevas. Generá algunas o escribí una." },
  { value: "producir", label: "Para producir", statuses: ["selected"], empty: "Las ideas elegidas quedan acá mientras se arma el video." },
  { value: "listos", label: "Listos", statuses: ["ready", "publishing"], empty: "Los videos terminados aparecen acá para que los apruebes." },
  { value: "publicados", label: "Publicados", statuses: ["published"], empty: "Todavía no publicaste ningún video." },
  { value: "descartados", label: "Descartados", statuses: ["discarded"], empty: "No hay ideas descartadas." },
];

const EMPTY_SCENE: Scene = { text: "", highlight: "", cardTitle: "", cardSubtitle: "", footage: "" };
const EMPTY_IDEA: IdeaContent = { title: "", scenes: [EMPTY_SCENE], caption: "", hashtags: [], facts: [] };

const when = new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function words(scenes: Scene[]): number {
  return scenes.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
}

/** Ideas de videos cortos: se generan con Claude, se arma el video en el servidor y se aprueban acá. */
export function MarketingSection() {
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [setup, setSetup] = useState<MarketingSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("ideas");
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState("3");
  const [generating, setGenerating] = useState(false);
  const [editing, setEditing] = useState<{ id: string | null; content: IdeaContent } | null>(null);
  const [approving, setApproving] = useState<Idea | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rendering, setRendering] = useState<string[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
  const [date, setDate] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api<{ ideas: Idea[]; setup: MarketingSetup }>(ENDPOINT);
      setIdeas(data.ideas);
      setSetup(data.setup);
      setError(null);
    } catch (err) {
      setIdeas([]);
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const replace = useCallback((idea: Idea) => setIdeas((all) => (all ?? []).map((i) => (i.id === idea.id ? idea : i))), []);

  // Instagram procesa el video durante unos minutos: se consulta hasta que queda publicado.
  const publishing = (ideas ?? []).filter((i) => i.status === "publishing").map((i) => i.id).join(",");
  useEffect(() => {
    if (!publishing) return;
    const check = async () => {
      for (const id of publishing.split(",")) {
        try {
          const { idea } = await api<{ idea: Idea }>(ENDPOINT, { method: "POST", json: { action: "advance", id } });
          replace(idea);
          if (idea.status === "published") notifyOk(`Se publicó «${idea.title}»`);
        } catch {
          /* se reintenta en el próximo ciclo */
        }
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 20_000);
    return () => window.clearInterval(timer);
  }, [publishing, replace]);

  async function run(id: string, action: () => Promise<void>) {
    setBusy(id);
    try {
      await action();
    } catch (err) {
      notifyError(err);
    } finally {
      setBusy(null);
    }
  }

  async function generate() {
    setGenerating(true);
    try {
      const data = await api<{ ideas: Idea[] }>(ENDPOINT, { method: "POST", json: { action: "generate", topic, count: Number(count) } });
      setIdeas((all) => [...data.ideas, ...(all ?? [])]);
      setTab("ideas");
      setTopic("");
    } catch (err) {
      notifyError(err);
    } finally {
      setGenerating(false);
    }
  }

  const move = (idea: Idea, status: IdeaStatus) =>
    run(idea.id, async () => replace((await api<{ idea: Idea }>(ENDPOINT, { method: "PATCH", json: { id: idea.id, status } })).idea));

  /** Arma el video en el servidor. Se puede seguir usando el panel mientras tanto. */
  async function render(idea: Idea) {
    setRendering((ids) => [...ids, idea.id]);
    try {
      if (idea.status === "idea") {
        replace((await api<{ idea: Idea }>(ENDPOINT, { method: "PATCH", json: { id: idea.id, status: "selected" } })).idea);
        setTab("producir");
      }
      replace((await api<{ idea: Idea }>(`${ENDPOINT}/render`, { method: "POST", json: { id: idea.id } })).idea);
      setTab("listos");
      notifyOk(`El video de «${idea.title}» está listo para revisar`);
    } catch (err) {
      notifyError(err);
      void load();
    } finally {
      setRendering((ids) => ids.filter((id) => id !== idea.id));
    }
  }

  /** Sube un video hecho aparte, directo a Supabase, y deja la idea en «Listos». */
  const upload = (idea: Idea, file: File | null) => {
    if (!file) return;
    if (file.type !== "video/mp4") return notifyError(new Error("El video tiene que ser MP4"));
    if (file.size > MAX_VIDEO_MB * 1024 * 1024) return notifyError(new Error(`El video pesa más de ${MAX_VIDEO_MB} MB`));
    void run(idea.id, async () => {
      setUploading(idea.id);
      try {
        const { path, url } = await api<{ path: string; url: string }>(ENDPOINT, { method: "POST", json: { action: "uploadUrl", id: idea.id } });
        const response = await fetch(url, { method: "PUT", headers: { "content-type": "video/mp4" }, body: file });
        if (!response.ok) throw new Error(`No se pudo subir el video (${response.status})`);
        replace((await api<{ idea: Idea }>(ENDPOINT, { method: "POST", json: { action: "attach", id: idea.id, path } })).idea);
        setTab("listos");
        notifyOk(`El video de «${idea.title}» está listo para revisar`);
      } finally {
        setUploading(null);
      }
    });
  };

  const schedule = (idea: Idea, at: string | null) =>
    run(idea.id, async () => {
      replace((await api<{ idea: Idea }>(ENDPOINT, { method: "POST", json: { action: "schedule", id: idea.id, at } })).idea);
      setApproving(null);
      notifyOk(at ? `«${idea.title}» se publica el ${when.format(new Date(at))}` : "Se canceló la publicación programada");
    });

  function approve(idea: Idea) {
    setDate("");
    setApproving(idea);
  }

  const remove = (idea: Idea) => {
    if (!window.confirm(`¿Borrar «${idea.title}»? No se puede deshacer.`)) return;
    void run(idea.id, async () => {
      await api(`${ENDPOINT}?id=${idea.id}`, { method: "DELETE" });
      setIdeas((all) => (all ?? []).filter((i) => i.id !== idea.id));
    });
  };

  const publish = (idea: Idea) =>
    run(idea.id, async () => {
      try {
        replace((await api<{ idea: Idea }>(ENDPOINT, { method: "POST", json: { action: "publish", id: idea.id } })).idea);
        setApproving(null);
      } catch (err) {
        void load();
        throw err;
      }
    });

  const missing = setup
    ? [
        !setup.footage && "PIXABAY_API_KEY, para buscar las tomas de los videos.",
        !setup.voice && "ELEVENLABS_API_KEY y ELEVENLABS_VOICE_ID, para la voz. Sin esto salen solo con subtítulos.",
        !setup.instagram && "INSTAGRAM_USER_ID e INSTAGRAM_ACCESS_TOKEN, para publicar.",
      ].filter((item): item is string => Boolean(item))
    : [];
  const locked = (idea: Idea) => busy === idea.id || rendering.includes(idea.id);
  const current = TABS.find((t) => t.value === tab)!;
  const visible = (ideas ?? []).filter((i) => current.statuses.includes(i.status));
  const total = (statuses: IdeaStatus[]) => (ideas ?? []).filter((i) => statuses.includes(i.status)).length;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={1}>Marketing</Title>
          <Text size="sm" c="dimmed">
            Videos cortos para el Instagram de Magon, de la idea a la publicación.
          </Text>
        </div>
        <Button variant="default" leftSection={<IconPlus size={16} />} onClick={() => setEditing({ id: null, content: EMPTY_IDEA })}>
          Escribir una idea
        </Button>
      </Group>

      {error && <Alert color="yellow">{error}</Alert>}
      {missing.length > 0 && (
        <Alert color="yellow" title="Falta configurar en el servidor">
          {missing.map((item) => (
            <Text key={item} size="sm">
              {item}
            </Text>
          ))}
        </Alert>
      )}

      <Paper p="md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void generate();
          }}
        >
          <Group align="flex-end" gap="sm">
            <TextInput
              label="Tema"
              placeholder="Opcional: inventos que cambiaron los comercios, errores famosos de software…"
              value={topic}
              maxLength={500}
              onChange={(e) => setTopic(e.currentTarget.value)}
              style={{ flex: "1 1 280px" }}
            />
            <Select label="Cantidad" data={["1", "2", "3", "4", "5"]} value={count} onChange={(v) => setCount(v ?? "3")} allowDeselect={false} w={90} />
            <Button type="submit" loading={generating} leftSection={<IconSparkles size={16} />}>
              Generar ideas
            </Button>
          </Group>
        </form>
        {generating && (
          <Text size="xs" c="dimmed" mt="xs">
            Claude está escribiendo los guiones. Puede tardar hasta un minuto.
          </Text>
        )}
      </Paper>

      <SegmentedControl
        value={tab}
        onChange={setTab}
        style={{ alignSelf: "flex-start", maxWidth: "100%", overflowX: "auto" }}
        data={TABS.map((t) => ({ value: t.value, label: total(t.statuses) ? `${t.label} (${total(t.statuses)})` : t.label }))}
      />


      {ideas === null && <Loader size="sm" />}
      {ideas !== null && !error && visible.length === 0 && (
        <Text size="sm" c="dimmed">
          {current.empty}
        </Text>
      )}

      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
        {visible.map((idea) => (
          <Paper key={idea.id} p="md">
            <Group justify="space-between" wrap="nowrap" align="flex-start" mb="xs">
              <Text fw={600}>{idea.title}</Text>
              {idea.status === "publishing" ? (
                <Badge color="yellow" style={{ flexShrink: 0 }}>
                  Publicando
                </Badge>
              ) : idea.scheduledAt ? (
                <Badge leftSection={<IconCalendar size={12} />} style={{ flexShrink: 0 }}>
                  {when.format(new Date(idea.scheduledAt))}
                </Badge>
              ) : (
                <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                  {words(idea.scenes)} palabras
                </Text>
              )}
            </Group>

            <Group align="flex-start" wrap="nowrap" gap="md">
              {idea.videoUrl && (
                <video
                  src={idea.videoUrl}
                  controls
                  preload="metadata"
                  style={{ width: 170, aspectRatio: "9 / 16", borderRadius: 8, background: "#000", flexShrink: 0 }}
                />
              )}
              <Stack gap={4} style={{ minWidth: 0 }}>
                {idea.scenes.map((scene, index) => (
                  <Text key={index} size="sm">
                    {scene.text}
                  </Text>
                ))}
              </Stack>
            </Group>

            {idea.facts.length > 0 && (idea.status === "idea" || idea.status === "selected") && (
              <>
                <Text size="xs" fw={600} mt="sm">
                  Datos para comprobar
                </Text>
                {idea.facts.map((fact, index) => (
                  <Text key={index} size="xs" c="dimmed">
                    {fact}
                  </Text>
                ))}
              </>
            )}

            {rendering.includes(idea.id) && (
              <Group gap="xs" mt="sm" wrap="nowrap">
                <Loader size="xs" />
                <Text size="sm" c="dimmed">
                  Armando el video. Tarda uno o dos minutos; podés seguir usando el panel.
                </Text>
              </Group>
            )}

            {uploading === idea.id && (
              <Group gap="xs" mt="sm" wrap="nowrap">
                <Loader size="xs" />
                <Text size="sm" c="dimmed">
                  Subiendo el video. No cierres esta pestaña.
                </Text>
              </Group>
            )}

            {idea.lastError && !rendering.includes(idea.id) && (
              <Alert color="red" mt="sm" py="xs">
                {idea.lastError}
              </Alert>
            )}

            <Group gap="xs" mt="md">
              {(idea.status === "idea" || idea.status === "selected") && (
                <Button size="xs" leftSection={<IconMovie size={14} />} disabled={!setup?.footage || locked(idea)} onClick={() => void render(idea)}>
                  Crear video
                </Button>
              )}
              {idea.status === "selected" && (
                <Button size="xs" variant="default" disabled={locked(idea)} onClick={() => void move(idea, "idea")}>
                  Volver a ideas
                </Button>
              )}
              {idea.status === "ready" && (
                <>
                  <Button size="xs" leftSection={<IconBrandInstagram size={14} />} disabled={!setup?.instagram || locked(idea)} onClick={() => approve(idea)}>
                    {idea.scheduledAt ? "Cambiar horario" : "Aprobar"}
                  </Button>
                  {idea.scheduledAt && (
                    <Button size="xs" variant="default" disabled={locked(idea)} onClick={() => void schedule(idea, null)}>
                      Cancelar publicación
                    </Button>
                  )}
                  <Button size="xs" variant="default" disabled={!setup?.footage || locked(idea)} onClick={() => void render(idea)}>
                    Crear otra versión
                  </Button>
                </>
              )}
              {idea.status === "discarded" && (
                <Button size="xs" variant="default" disabled={locked(idea)} onClick={() => void move(idea, "idea")}>
                  Recuperar
                </Button>
              )}
              {idea.permalink && (
                <Anchor size="sm" href={idea.permalink} target="_blank" rel="noreferrer">
                  Ver en Instagram
                </Anchor>
              )}
              {(idea.status === "idea" || idea.status === "selected" || idea.status === "ready") && (
                <>
                  <FileButton accept="video/mp4" onChange={(file) => upload(idea, file)} disabled={locked(idea)}>
                    {(props) => (
                      <Button {...props} size="xs" variant="default" leftSection={<IconUpload size={14} />} disabled={locked(idea)}>
                        Subir video
                      </Button>
                    )}
                  </FileButton>
                  <Button size="xs" variant="subtle" disabled={locked(idea)} onClick={() => setEditing({ id: idea.id, content: idea })}>
                    Editar
                  </Button>
                  <Button size="xs" variant="subtle" color="gray" disabled={locked(idea)} onClick={() => void move(idea, "discarded")}>
                    Descartar
                  </Button>
                </>
              )}
              {idea.status === "discarded" && (
                <ActionIcon variant="subtle" color="gray" disabled={locked(idea)} onClick={() => remove(idea)} aria-label="Borrar idea">
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>
          </Paper>
        ))}
      </SimpleGrid>

      {editing && (
        <IdeaEditor
          key={editing.id ?? "nueva"}
          id={editing.id}
          initial={editing.content}
          onClose={() => setEditing(null)}
          onSaved={(idea) => {
            if (editing.id) replace(idea);
            else {
              setIdeas((all) => [idea, ...(all ?? [])]);
              setTab("ideas");
            }
            setEditing(null);
          }}
        />
      )}

      <Modal opened={approving !== null} onClose={() => setApproving(null)} title="Publicar en Instagram">
        {approving && (
          <Stack gap="sm">
            <Text size="sm">«{approving.title}» se publica como reel con este texto:</Text>
            <Paper p="sm" mah={280} style={{ overflowY: "auto" }}>
              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                {fullCaption(approving)}
              </Text>
            </Paper>
            <TextInput
              label="Día y hora"
              description="Vacío se publica ahora. Con fecha sale solo, unos 10 a 30 minutos después de esa hora."
              type="datetime-local"
              value={date}
              onChange={(e) => setDate(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setApproving(null)}>
                Cancelar
              </Button>
              <Button
                loading={busy === approving.id}
                onClick={() => void (date ? schedule(approving, new Date(date).toISOString()) : publish(approving))}
              >
                {date ? "Programar" : "Publicar ahora"}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}

function IdeaEditor({
  id,
  initial,
  onClose,
  onSaved,
}: {
  id: string | null;
  initial: IdeaContent;
  onClose: () => void;
  onSaved: (idea: Idea) => void;
}) {
  const [form, setForm] = useState<IdeaContent>({
    title: initial.title,
    scenes: initial.scenes,
    caption: initial.caption,
    hashtags: initial.hashtags,
    facts: initial.facts,
  });
  const [saving, setSaving] = useState(false);
  const setScene = (index: number, changes: Partial<Scene>) =>
    setForm((f) => ({ ...f, scenes: f.scenes.map((s, i) => (i === index ? { ...s, ...changes } : s)) }));
  const length = fullCaption(form).length;

  async function save() {
    setSaving(true);
    try {
      const { idea } = id
        ? await api<{ idea: Idea }>(ENDPOINT, { method: "PATCH", json: { id, ...form } })
        : await api<{ idea: Idea }>(ENDPOINT, { method: "POST", json: { action: "create", ...form } });
      onSaved(idea);
    } catch (err) {
      notifyError(err);
      setSaving(false);
    }
  }

  return (
    <Modal opened onClose={onClose} size="xl" title={id ? "Editar idea" : "Nueva idea"}>
      <Stack gap="sm">
        <TextInput label="Título" value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.currentTarget.value })} data-autofocus />
        <Text size="sm" fw={600}>
          Guion ({words(form.scenes)} palabras; entre 70 y 90 son unos 30 segundos)
        </Text>
        {form.scenes.map((scene, index) => (
          <Paper key={index} p="sm">
            <Group justify="space-between" mb={4}>
              <Text size="xs" c="dimmed">
                Escena {index + 1}
              </Text>
              <ActionIcon
                variant="subtle"
                color="gray"
                disabled={form.scenes.length === 1}
                onClick={() => setForm({ ...form, scenes: form.scenes.filter((_, i) => i !== index) })}
                aria-label={`Quitar escena ${index + 1}`}
              >
                <IconTrash size={14} />
              </ActionIcon>
            </Group>
            <Textarea label="Lo que se dice" autosize value={scene.text} maxLength={300} onChange={(e) => setScene(index, { text: e.currentTarget.value })} />
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" mt="xs">
              <TextInput
                label="Palabra resaltada"
                value={scene.highlight}
                maxLength={60}
                error={scene.highlight && !scene.text.toLowerCase().includes(scene.highlight.trim().toLowerCase()) ? "No está en la frase" : undefined}
                onChange={(e) => setScene(index, { highlight: e.currentTarget.value })}
              />
              <TextInput label="Qué se ve (en inglés)" value={scene.footage} maxLength={120} onChange={(e) => setScene(index, { footage: e.currentTarget.value })} />
              <TextInput label="Cartel" value={scene.cardTitle} maxLength={40} onChange={(e) => setScene(index, { cardTitle: e.currentTarget.value })} />
              <TextInput label="Detalle del cartel" value={scene.cardSubtitle} maxLength={50} onChange={(e) => setScene(index, { cardSubtitle: e.currentTarget.value })} />
            </SimpleGrid>
          </Paper>
        ))}
        <Button
          variant="default"
          leftSection={<IconPlus size={16} />}
          disabled={form.scenes.length >= MAX_SCENES}
          onClick={() => setForm({ ...form, scenes: [...form.scenes, EMPTY_SCENE] })}
        >
          Agregar escena
        </Button>
        <Textarea
          label="Texto de la publicación"
          autosize
          minRows={4}
          maxRows={14}
          value={form.caption}
          onChange={(e) => setForm({ ...form, caption: e.currentTarget.value })}
          error={length > MAX_CAPTION ? `Con los hashtags son ${length} caracteres; el máximo es ${MAX_CAPTION}` : undefined}
        />
        <TagsInput label="Hashtags" value={form.hashtags} maxTags={MAX_HASHTAGS} onChange={(hashtags) => setForm({ ...form, hashtags })} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={saving} disabled={!form.title.trim() || !form.scenes.some((s) => s.text.trim())} onClick={() => void save()}>
            Guardar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
