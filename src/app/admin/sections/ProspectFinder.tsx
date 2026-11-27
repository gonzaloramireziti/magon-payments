"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Code,
  Group,
  Modal,
  Paper,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import {
  IconArrowUpRight,
  IconBrandInstagram,
  IconCheck,
  IconCopy,
  IconEye,
  IconRadar,
  IconRotate,
  IconSearch,
  IconX,
} from "@tabler/icons-react";
import { api, notifyError, notifyOk } from "../lib/api";
import { normalizeText, relative } from "../lib/format";
import { StatCard } from "./StatCard";

type FindStatus = "new" | "contacted" | "discarded" | "promoted";
type Find = {
  id: string;
  project_type: string;
  ig_handle: string;
  profile_url: string;
  display_name: string | null;
  snippet: string | null;
  locality_id: string;
  category_id: string;
  locality_name: string;
  category_name: string;
  score: number;
  signals: string[];
  has_solution: boolean;
  status: FindStatus;
  contacted_at: string | null;
  prospect_id: string | null;
  created_at: string;
  demo_url: string;
  message: string;
};
type Run = { id: string; locality_id: string; category_id: string; results_count: number; new_count: number; created_at: string };
type Config = {
  provider: string | null;
  projectTypes: Array<{ id: string; label: string; demoUrl: string }>;
  localities: Array<{ id: string; name: string; priority: 1 | 2 }>;
  categories: Array<{ id: string; name: string }>;
};
type Data = { config: Config; finds: Find[]; runs: Run[]; combosDone: number; combosTotal: number };

const VIEWS: Array<{ value: FindStatus; label: string }> = [
  { value: "new", label: "Por contactar" },
  { value: "contacted", label: "Contactados" },
  { value: "promoted", label: "En Prospectos" },
  { value: "discarded", label: "Descartados" },
];

function scoreColor(score: number): string {
  if (score >= 70) return "teal";
  if (score >= 45) return "yellow";
  return "gray";
}

export function ProspectFinderSection({ onOpenProspects }: { onOpenProspects: () => void }) {
  const [projectType, setProjectType] = useState("whatsapp-checkout");
  const [data, setData] = useState<Data | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [locality, setLocality] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [batch, setBatch] = useState("3");
  const [searching, setSearching] = useState(false);
  const [view, setView] = useState<FindStatus>("new");
  const [query, setQuery] = useState("");
  const [localityFilter, setLocalityFilter] = useState<string | null>(null);
  const [showSolved, setShowSolved] = useState(false);
  const [promoting, setPromoting] = useState<Find | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<Data>(`/api/admin/prospect-finder?type=${encodeURIComponent(projectType)}`));
    } catch (error) {
      if ((error as { code?: string }).code === "MIGRATION_MISSING") setUnavailable(true);
      else notifyError(error);
    }
  }, [projectType]);

  useEffect(() => {
    void load();
  }, [load]);

  const config = data?.config;
  const finds = data?.finds ?? [];
  const type = config?.projectTypes.find((t) => t.id === projectType);
  const localityName = useMemo(() => new Map(config?.localities.map((l) => [l.id, l.name]) ?? []), [config]);
  const categoryName = useMemo(() => new Map(config?.categories.map((c) => [c.id, c.name]) ?? []), [config]);

  const counts = useMemo(() => {
    const c: Record<FindStatus, number> = { new: 0, contacted: 0, discarded: 0, promoted: 0 };
    for (const f of finds) if (showSolved || !f.has_solution || f.status !== "new") c[f.status]++;
    return c;
  }, [finds, showSolved]);

  const filtered = useMemo(() => {
    const q = normalizeText(query.trim().replace(/^@/, ""));
    return finds.filter((f) => {
      if (f.status !== view) return false;
      if (view === "new" && f.has_solution && !showSolved) return false;
      if (localityFilter && f.locality_id !== localityFilter) return false;
      if (!q) return true;
      return normalizeText([f.ig_handle, f.display_name, f.snippet, f.category_name, f.locality_name].filter(Boolean).join(" ")).includes(q);
    });
  }, [finds, view, showSolved, localityFilter, query]);

  const foundLocalities = useMemo(() => {
    const ids = [...new Set(finds.map((f) => f.locality_id))];
    return ids.map((id) => ({ value: id, label: localityName.get(id) ?? id })).sort((a, b) => a.label.localeCompare(b.label));
  }, [finds, localityName]);

  async function search() {
    setSearching(true);
    try {
      const result = await api<{ runs: Run[]; newCount: number }>("/api/admin/prospect-finder", {
        method: "POST",
        json: { search: { projectType, localityId: locality, categoryId: category, batch: Number(batch) } },
      });
      const where = result.runs.map((r) => `${categoryName.get(r.category_id)} en ${localityName.get(r.locality_id)}`).join(" · ");
      notifyOk(result.newCount ? `${result.newCount} cuenta${result.newCount === 1 ? "" : "s"} nueva${result.newCount === 1 ? "" : "s"} (${where})` : `Sin cuentas nuevas (${where})`);
      setView("new");
      await load();
    } catch (error) {
      notifyError(error);
    } finally {
      setSearching(false);
    }
  }

  function replace(find: Find) {
    setData((d) => (d ? { ...d, finds: d.finds.map((f) => (f.id === find.id ? find : f)) } : d));
  }

  async function setStatus(f: Find, status: "new" | "contacted" | "discarded") {
    setBusyId(f.id);
    try {
      const { find } = await api<{ find: Find }>("/api/admin/prospect-finder", { method: "POST", json: { status: { id: f.id, status } } });
      replace(find);
    } catch (error) {
      notifyError(error);
    } finally {
      setBusyId(null);
    }
  }

  async function copyMessage(f: Find) {
    try {
      await navigator.clipboard.writeText(f.message);
      notifyOk(`Mensaje para @${f.ig_handle} copiado. Pegalo en el DM de Instagram.`);
    } catch {
      notifyError(new Error("No se pudo copiar. Copialo a mano desde «Ver mensaje»."));
    }
  }

  async function copyAndOpen(f: Find) {
    await copyMessage(f);
    window.open(f.profile_url, "_blank", "noopener");
  }

  const coverage = data ? Math.round((data.combosDone / Math.max(1, data.combosTotal)) * 1000) / 10 : 0;

  return (
    <Stack gap="md">
      <div>
        <Title order={1}>Buscador de prospectos</Title>
        <Text size="sm" c="dimmed">
          Encuentra comercios en Instagram que venden por mensajes y todavía no tienen tienda online. Les escribís a mano con la demo
          personalizada y, si responden, los levantás a Prospectos.
        </Text>
      </div>

      {unavailable && <Alert color="yellow">Falta correr la migración 019 (supabase/migrations/019_prospect_finder.sql).</Alert>}
      {config && !config.provider && (
        <Alert color="yellow" title="Falta configurar el buscador web">
          Cargá en las variables de entorno <Code>SERPER_API_KEY</Code> (serper.dev, resultados de Google) o{" "}
          <Code>BRAVE_SEARCH_API_KEY</Code> (Brave Search API) y volvé a desplegar.
        </Alert>
      )}

      <Paper p="md">
        <Group align="flex-end" gap="sm" wrap="wrap">
          <Select
            label="Tipo de proyecto"
            data={config?.projectTypes.map((t) => ({ value: t.id, label: t.label })) ?? []}
            value={projectType}
            onChange={(v) => v && setProjectType(v)}
            allowDeselect={false}
            w={240}
          />
          <Select
            label="Localidad (Buenos Aires)"
            placeholder="Automática: las menos buscadas"
            data={[
              { group: "Conurbano y ciudades grandes", items: (config?.localities ?? []).filter((l) => l.priority === 1).map((l) => ({ value: l.id, label: l.name })) },
              { group: "Interior", items: (config?.localities ?? []).filter((l) => l.priority === 2).map((l) => ({ value: l.id, label: l.name })) },
            ]}
            value={locality}
            onChange={setLocality}
            searchable
            clearable
            w={260}
          />
          <Select
            label="Rubro"
            placeholder="Automático"
            data={config?.categories.map((c) => ({ value: c.id, label: c.name })) ?? []}
            value={category}
            onChange={setCategory}
            searchable
            clearable
            w={220}
          />
          <div>
            <Text size="sm" fw={500} mb={4}>
              Búsquedas por tanda
            </Text>
            <SegmentedControl value={batch} onChange={setBatch} data={["1", "3", "5"]} />
          </div>
          <Button leftSection={<IconRadar size={16} />} onClick={search} loading={searching} disabled={!config?.provider}>
            Buscar
          </Button>
          {type && (
            <Anchor href={type.demoUrl} target="_blank" rel="noreferrer" size="sm" ml="auto">
              <Group gap={4}>
                <IconEye size={16} /> Ver la demo
              </Group>
            </Anchor>
          )}
        </Group>
        {data && (
          <Group mt="md" gap="sm" wrap="nowrap">
            <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
              Cobertura: {data.combosDone} de {data.combosTotal} combinaciones localidad × rubro ({coverage}%)
            </Text>
            <Progress value={coverage} size="sm" style={{ flex: 1 }} />
          </Group>
        )}
      </Paper>

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <StatCard label="Por contactar" value={String(counts.new)} color={counts.new ? "teal" : undefined} />
        <StatCard label="Contactados" value={String(counts.contacted)} hint="Esperando respuesta" />
        <StatCard label="En Prospectos" value={String(counts.promoted)} />
        <StatCard
          label="Última búsqueda"
          value={data?.runs[0] ? relative(data.runs[0].created_at) : "—"}
          hint={data?.runs[0] ? `${categoryName.get(data.runs[0].category_id)} en ${localityName.get(data.runs[0].locality_id)}: ${data.runs[0].new_count} nuevas` : undefined}
        />
      </SimpleGrid>

      <Paper p="md">
        <Group gap="sm" mb="sm" wrap="wrap">
          <SegmentedControl
            value={view}
            onChange={(v) => setView(v as FindStatus)}
            data={VIEWS.map((v) => ({ value: v.value, label: `${v.label} (${counts[v.value]})` }))}
          />
          <TextInput
            placeholder="Buscar cuenta, rubro, texto…"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            style={{ flex: 1, minWidth: 200 }}
          />
          <Select placeholder="Localidad" data={foundLocalities} value={localityFilter} onChange={setLocalityFilter} clearable searchable w={200} />
          {view === "new" && (
            <Checkbox label="Mostrar los que ya tienen tienda" checked={showSolved} onChange={(e) => setShowSolved(e.currentTarget.checked)} />
          )}
        </Group>

        <Table.ScrollContainer minWidth={900}>
          <Table highlightOnHover verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Cuenta</Table.Th>
                <Table.Th>Rubro · Localidad</Table.Th>
                <Table.Th>Puntaje</Table.Th>
                <Table.Th>Señales</Table.Th>
                <Table.Th style={{ textAlign: "right" }}>Acciones</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {filtered.map((f) => (
                <Table.Tr key={f.id}>
                  <Table.Td maw={280}>
                    <Group gap={6} wrap="nowrap">
                      <IconBrandInstagram size={16} color="var(--mantine-color-pink-6)" style={{ flex: "none" }} />
                      <Anchor href={f.profile_url} target="_blank" rel="noreferrer" size="sm" fw={600}>
                        @{f.ig_handle}
                      </Anchor>
                    </Group>
                    {f.display_name && (
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {f.display_name}
                      </Text>
                    )}
                    {f.snippet && (
                      <Tooltip label={f.snippet} multiline w={360} withArrow openDelay={300}>
                        <Text size="xs" c="dimmed" lineClamp={1} style={{ cursor: "help" }}>
                          {f.snippet}
                        </Text>
                      </Tooltip>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{f.category_name}</Text>
                    <Text size="xs" c="dimmed">
                      {f.locality_name}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge color={scoreColor(f.score)} variant="light">
                      {f.score}
                    </Badge>
                  </Table.Td>
                  <Table.Td maw={260}>
                    <Group gap={4}>
                      {f.signals.slice(0, 3).map((s) => (
                        <Badge key={s} size="xs" variant="outline" color={/^Tiene/.test(s) ? "red" : "gray"}>
                          {s}
                        </Badge>
                      ))}
                      {f.signals.length > 3 && (
                        <Tooltip label={f.signals.slice(3).join(" · ")}>
                          <Badge size="xs" variant="outline" color="gray">
                            +{f.signals.length - 3}
                          </Badge>
                        </Tooltip>
                      )}
                    </Group>
                    {f.contacted_at && f.status !== "new" && (
                      <Text size="xs" c="dimmed" mt={2}>
                        Contactado {relative(f.contacted_at)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={6} justify="flex-end" wrap="nowrap">
                      {f.status === "promoted" ? (
                        <Button size="xs" variant="light" rightSection={<IconArrowUpRight size={14} />} onClick={onOpenProspects}>
                          Ver en Prospectos
                        </Button>
                      ) : (
                        <>
                          <Tooltip label="Copiar el mensaje con la demo personalizada y abrir el perfil">
                            <Button size="xs" variant="light" color="pink" leftSection={<IconCopy size={14} />} onClick={() => copyAndOpen(f)}>
                              Copiar y abrir IG
                            </Button>
                          </Tooltip>
                          <Tooltip label="Ver la demo que le llega">
                            <ActionIcon variant="subtle" component="a" href={f.demo_url} target="_blank" rel="noreferrer" aria-label="Ver demo">
                              <IconEye size={16} />
                            </ActionIcon>
                          </Tooltip>
                          {f.status === "new" && (
                            <Tooltip label="Marcar como contactado">
                              <ActionIcon variant="subtle" color="teal" loading={busyId === f.id} onClick={() => setStatus(f, "contacted")} aria-label="Contactado">
                                <IconCheck size={16} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                          {f.status !== "discarded" ? (
                            <Tooltip label="Descartar">
                              <ActionIcon variant="subtle" color="gray" loading={busyId === f.id} onClick={() => setStatus(f, "discarded")} aria-label="Descartar">
                                <IconX size={16} />
                              </ActionIcon>
                            </Tooltip>
                          ) : (
                            <Tooltip label="Volver a Por contactar">
                              <ActionIcon variant="subtle" loading={busyId === f.id} onClick={() => setStatus(f, "new")} aria-label="Restaurar">
                                <IconRotate size={16} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                          <Button size="xs" onClick={() => setPromoting(f)}>
                            Levantar
                          </Button>
                        </>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>

        {data && filtered.length === 0 && (
          <Text c="dimmed" ta="center" py="xl" size="sm">
            {finds.length === 0
              ? "Todavía no hay cuentas. Tocá «Buscar» para la primera tanda."
              : view === "new"
                ? "No quedan cuentas por contactar con estos filtros. Corré otra tanda de búsqueda."
                : "No hay cuentas en esta vista."}
          </Text>
        )}
      </Paper>

      <PromoteModal
        find={promoting}
        onClose={() => setPromoting(null)}
        onDone={(find) => {
          replace(find);
          setPromoting(null);
          notifyOk(`@${find.ig_handle} pasó a Prospectos`);
        }}
      />
    </Stack>
  );
}

function PromoteModal({ find, onClose, onDone }: { find: Find | null; onClose: () => void; onDone: (find: Find) => void }) {
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [interest, setInterest] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPhone("");
    setNotes("");
    setInterest(null);
  }, [find?.id]);

  async function save() {
    if (!find) return;
    setSaving(true);
    try {
      const result = await api<{ find: Find }>("/api/admin/prospect-finder", {
        method: "POST",
        json: { promote: { id: find.id, phone: phone || null, notes, interestLevel: interest } },
      });
      onDone(result.find);
    } catch (error) {
      notifyError(error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal opened={!!find} onClose={onClose} title={find ? `Levantar @${find.ig_handle} a Prospectos` : ""} centered>
      {find && (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            Se crea el prospecto «{find.display_name || `@${find.ig_handle}`}» con fuente Instagram, el perfil, la demo que le mandaste y las
            señales del buscador en las observaciones.
          </Text>
          <TextInput label="WhatsApp (si te lo pasó)" placeholder="Ej: 11 5555-5555" value={phone} onChange={(e) => setPhone(e.currentTarget.value)} />
          <Select
            label="Interés"
            placeholder="Sin indicar"
            data={[
              { value: "high", label: "Alto" },
              { value: "medium", label: "Medio" },
              { value: "low", label: "Bajo" },
            ]}
            value={interest}
            onChange={setInterest}
            clearable
          />
          <Textarea label="Qué respondió" placeholder="Ej: le interesa, pidió precio, vende unos 40 productos…" autosize minRows={2} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={save} loading={saving}>
              Levantar a Prospectos
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
