"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Divider,
  Group,
  Modal,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { IconArrowRight, IconBrandWhatsapp, IconPlus, IconSearch } from "@tabler/icons-react";
import { api, notifyError, notifyOk } from "../lib/api";
import { normalizeText, relative, shortDate } from "../lib/format";
import { StatCard } from "./StatCard";
import { meetingWhen, ProspectMeetings } from "./ProspectMeetings";

export type ProspectSource = "referral" | "instagram" | "web" | "facebook" | "seller";
export type InterestLevel = "low" | "medium" | "high";
export type Prospect = {
  id: string;
  name: string;
  phone: string | null;
  alt_contact: string | null;
  project_title: string;
  notes: string | null;
  interest_level: InterestLevel | null;
  source: ProspectSource;
  referred_by_client_id: string | null;
  referred_by_name: string | null;
  lead_id: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  next_meeting: { id: string; due_at: string } | null;
};

const SOURCES: Array<{ value: ProspectSource; label: string }> = [
  { value: "referral", label: "Recomendado por un cliente" },
  { value: "instagram", label: "Instagram" },
  { value: "web", label: "Web" },
  { value: "facebook", label: "Facebook" },
  { value: "seller", label: "Vendedor" },
];
const SOURCE_LABEL = Object.fromEntries(SOURCES.map((s) => [s.value, s.label])) as Record<ProspectSource, string>;

const INTEREST: Record<InterestLevel, { label: string; color: string }> = {
  low: { label: "Bajo", color: "gray" },
  medium: { label: "Medio", color: "yellow" },
  high: { label: "Alto", color: "teal" },
};

type ClientOption = { id: string; name: string; active?: boolean };

/** Link de WhatsApp a partir del teléfono (solo dígitos). Null si no parece un número. */
function whatsappUrl(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

export function ProspectsSection({ clients }: { clients: ClientOption[] }) {
  const [prospects, setProspects] = useState<Prospect[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [editing, setEditing] = useState<Partial<Prospect> | null>(null);
  const [search, setSearch] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [interest, setInterest] = useState<string | null>(null);
  const [view, setView] = useState<"pending" | "sales" | "all">("pending");

  const load = useCallback(async () => {
    try {
      const data = await api<{ prospects: Prospect[] }>("/api/admin/prospects");
      setProspects(data.prospects);
    } catch (error) {
      if ((error as { code?: string }).code === "MIGRATION_MISSING") setUnavailable(true);
      else notifyError(error);
      setProspects([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const all = prospects ?? [];
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
  const thisMonth = all.filter((p) => p.created_at >= monthStart).length;
  const high = all.filter((p) => p.interest_level === "high" && !p.lead_id).length;
  const inSales = all.filter((p) => p.lead_id).length;

  const topSource = useMemo(() => {
    const counts: Partial<Record<ProspectSource, number>> = {};
    for (const p of all) counts[p.source] = (counts[p.source] ?? 0) + 1;
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    return best ? `${SOURCE_LABEL[best[0] as ProspectSource]} (${best[1]})` : "—";
  }, [all]);

  const filtered = useMemo(() => {
    const q = normalizeText(search.trim());
    return all.filter((p) => {
      if (view === "pending" && p.lead_id) return false;
      if (view === "sales" && !p.lead_id) return false;
      if (source && p.source !== source) return false;
      if (interest === "none" ? p.interest_level !== null : interest && p.interest_level !== interest) return false;
      if (!q) return true;
      return normalizeText(
        [p.name, p.phone, p.alt_contact, p.project_title, p.notes, p.referred_by_name].filter(Boolean).join(" ")
      ).includes(q);
    });
  }, [all, search, source, interest, view]);

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={1}>Prospectos</Title>
          <Text size="sm" c="dimmed">
            Personas interesadas en un desarrollo. Cuando avanza la charla, pasalo a Ventas con un clic.
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing({})}>
          Nuevo prospecto
        </Button>
      </Group>

      {unavailable && <Alert color="yellow">Falta correr la migración 016 (supabase/migrations/016_prospects.sql).</Alert>}

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <StatCard label="Sin pasar a Ventas" value={String(all.length - inSales)} />
        <StatCard label="Nuevos este mes" value={String(thisMonth)} />
        <StatCard label="Interés alto" value={String(high)} hint="Pendientes de pasar a Ventas" color={high ? "teal" : undefined} />
        <StatCard label="Fuente principal" value={topSource} />
      </SimpleGrid>

      <Paper p="md">
        <Group gap="sm" mb="sm" wrap="wrap">
          <TextInput
            placeholder="Buscar por nombre, teléfono, proyecto…"
            leftSection={<IconSearch size={16} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            style={{ flex: 1, minWidth: 220 }}
          />
          <Select placeholder="Fuente" data={SOURCES} value={source} onChange={setSource} clearable w={220} />
          <Select
            placeholder="Interés"
            data={[
              { value: "high", label: "Alto" },
              { value: "medium", label: "Medio" },
              { value: "low", label: "Bajo" },
              { value: "none", label: "Sin indicar" },
            ]}
            value={interest}
            onChange={setInterest}
            clearable
            w={150}
          />
          <SegmentedControl
            value={view}
            onChange={(v) => setView(v as typeof view)}
            data={[
              { value: "pending", label: "Pendientes" },
              { value: "sales", label: "En Ventas" },
              { value: "all", label: "Todos" },
            ]}
          />
        </Group>

        <Table.ScrollContainer minWidth={880}>
          <Table highlightOnHover verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Cliente</Table.Th>
                <Table.Th>Contacto</Table.Th>
                <Table.Th>Proyecto</Table.Th>
                <Table.Th>Interés</Table.Th>
                <Table.Th>Fuente</Table.Th>
                <Table.Th>Próxima reunión</Table.Th>
                <Table.Th>Alta</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {filtered.map((p) => {
                const wa = whatsappUrl(p.phone);
                return (
                  <Table.Tr key={p.id} style={{ cursor: "pointer" }} onClick={() => setEditing(p)}>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <Text size="sm" fw={600}>
                          {p.name}
                        </Text>
                        {p.lead_id && (
                          <Badge size="xs" color="grape" variant="dot">
                            En Ventas
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      {p.phone ? (
                        <Group gap={4} wrap="nowrap">
                          <Text size="sm">{p.phone}</Text>
                          {wa && (
                            <Anchor href={wa} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} c="teal" title="Abrir WhatsApp">
                              <IconBrandWhatsapp size={16} />
                            </Anchor>
                          )}
                        </Group>
                      ) : null}
                      {p.alt_contact && (
                        <Text size="xs" c="dimmed">
                          {p.alt_contact}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{p.project_title}</Text>
                      {p.notes && (
                        <Text size="xs" c="dimmed" lineClamp={1}>
                          {p.notes}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {p.interest_level ? (
                        <Badge size="sm" variant="light" color={INTEREST[p.interest_level].color}>
                          {INTEREST[p.interest_level].label}
                        </Badge>
                      ) : (
                        <Text size="xs" c="dimmed">
                          —
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{SOURCE_LABEL[p.source]}</Text>
                      {p.referred_by_name && (
                        <Text size="xs" c="dimmed">
                          por {p.referred_by_name}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {p.next_meeting ? (
                        <Text size="sm" c={new Date(p.next_meeting.due_at).getTime() < Date.now() ? "red" : undefined}>
                          {meetingWhen(p.next_meeting.due_at)}
                        </Text>
                      ) : (
                        <Text size="xs" c="dimmed">
                          —
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" title={shortDate(p.created_at)}>
                        {relative(p.created_at)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {prospects && filtered.length === 0 && (
          <Text size="sm" c="dimmed" ta="center" py="md">
            {all.length === 0 ? "Todavía no cargaste prospectos." : "Ningún prospecto coincide con el filtro."}
          </Text>
        )}
      </Paper>

      {editing && (
        <ProspectModal
          prospect={editing}
          clients={clients}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </Stack>
  );
}

function ProspectModal({
  prospect: initialProspect,
  clients,
  onClose,
  onSaved,
}: {
  prospect: Partial<Prospect>;
  clients: ClientOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  // Al «Guardar y agendar reunión» un prospecto nuevo pasa a ser existente sin cerrar el modal.
  const [prospect, setProspect] = useState<Partial<Prospect>>(initialProspect);
  const [scheduleOnOpen, setScheduleOnOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  const [form, setForm] = useState({
    name: prospect.name ?? "",
    phone: prospect.phone ?? "",
    altContact: prospect.alt_contact ?? "",
    projectTitle: prospect.project_title ?? "",
    notes: prospect.notes ?? "",
    interestLevel: (prospect.interest_level ?? null) as InterestLevel | null,
    source: (prospect.source ?? null) as ProspectSource | null,
    referredByClientId: prospect.referred_by_client_id ?? null,
  });
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);

  const missingContact = !form.phone.trim() && !form.altContact.trim();
  const valid = form.name.trim() && form.projectTitle.trim() && form.source && !missingContact;

  async function persist(): Promise<Prospect> {
    const data = await api<{ prospect: Prospect }>("/api/admin/prospects", {
      method: "POST",
      json: { ...(prospect.id ? { id: prospect.id } : {}), ...form },
    });
    return data.prospect;
  }

  async function saveAndSchedule() {
    setSaving(true);
    try {
      const saved = await persist();
      setProspect(saved);
      setScheduleOnOpen(true);
      setChanged(true);
    } catch (error) {
      notifyError(error);
    } finally {
      setSaving(false);
    }
  }

  function close() {
    // Si se creó el prospecto acá adentro, la lista tiene que refrescarse aunque se cierre sin guardar.
    if (changed) onSaved();
    else onClose();
  }

  async function save() {
    setSaving(true);
    try {
      await persist();
      onSaved();
    } catch (error) {
      notifyError(error);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!prospect.id || !window.confirm(`¿Borrar el prospecto «${prospect.name}»?`)) return;
    try {
      await api(`/api/admin/prospects?id=${encodeURIComponent(prospect.id)}`, { method: "DELETE" });
      onSaved();
    } catch (error) {
      notifyError(error);
    }
  }

  async function toSales() {
    if (!prospect.id || !window.confirm(`¿Pasar «${form.name}» a Ventas? Se crea un prospecto en etapa «Nuevo» con estos datos.`)) return;
    setSending(true);
    try {
      await persist();
      await api("/api/admin/prospects", { method: "POST", json: { toSales: prospect.id } });
      notifyOk(`${form.name} pasó a Ventas.`);
      onSaved();
    } catch (error) {
      notifyError(error);
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal opened onClose={close} title={prospect.id ? prospect.name : "Nuevo prospecto"} size="lg">
      <Stack gap="sm">
        <TextInput
          label="Nombre del cliente"
          withAsterisk
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.currentTarget.value })}
          data-autofocus
        />
        <Group grow align="flex-end">
          <TextInput
            label="Teléfono"
            placeholder="+54 9 11 …"
            value={form.phone}
            description="Este u otro contacto, uno es obligatorio"
            onChange={(e) => setForm({ ...form, phone: e.currentTarget.value })}
          />
          <TextInput
            label="Otro contacto"
            description={form.phone.trim() ? "Opcional" : "Email, Instagram…"}
            value={form.altContact}
            onChange={(e) => setForm({ ...form, altContact: e.currentTarget.value })}
          />
        </Group>
        <TextInput
          label="Título del proyecto"
          withAsterisk
          placeholder="Landing page para su negocio, sistema de turnos…"
          value={form.projectTitle}
          onChange={(e) => setForm({ ...form, projectTitle: e.currentTarget.value })}
        />
        <Group grow align="flex-end">
          <Select
            label="Fuente del contacto"
            withAsterisk
            data={SOURCES}
            value={form.source}
            onChange={(v) => setForm({ ...form, source: v as ProspectSource | null, referredByClientId: v === "referral" ? form.referredByClientId : null })}
          />
          <Select
            label="Nivel de interés (opcional)"
            data={[
              { value: "high", label: "Alto" },
              { value: "medium", label: "Medio" },
              { value: "low", label: "Bajo" },
            ]}
            value={form.interestLevel}
            onChange={(v) => setForm({ ...form, interestLevel: v as InterestLevel | null })}
            clearable
          />
        </Group>
        {form.source === "referral" && (
          <Select
            label="¿Qué cliente lo recomendó?"
            description="Opcional"
            data={clients.map((c) => ({ value: c.id, label: c.name }))}
            value={form.referredByClientId}
            onChange={(v) => setForm({ ...form, referredByClientId: v })}
            searchable
            clearable
          />
        )}
        <Textarea
          label="Observaciones"
          autosize
          minRows={3}
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.currentTarget.value })}
        />
        <Divider />
        {prospect.id ? (
          <ProspectMeetings prospectId={prospect.id} startAdding={scheduleOnOpen} onChange={() => setChanged(true)} />
        ) : (
          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              Guardalo para agendar una reunión presencial o virtual.
            </Text>
            <Button size="xs" variant="light" onClick={saveAndSchedule} loading={saving} disabled={!valid}>
              Guardar y agendar reunión
            </Button>
          </Group>
        )}
        <Divider />
        {prospect.id && (
          <Text size="xs" c="dimmed">
            Cargado {relative(prospect.created_at!)}
            {prospect.created_by_name ? ` por ${prospect.created_by_name}` : ""}
            {prospect.lead_id ? " · ya está en Ventas" : ""}
          </Text>
        )}
        <Group justify="space-between">
          <Group gap="xs">
            {prospect.id && !prospect.lead_id && (
              <Button variant="light" color="grape" leftSection={<IconArrowRight size={16} />} onClick={toSales} loading={sending} disabled={!valid}>
                Pasar a Ventas
              </Button>
            )}
            {prospect.id && (
              <Button variant="subtle" color="red" onClick={remove}>
                Borrar
              </Button>
            )}
          </Group>
          <Group gap="xs">
            <Button variant="default" onClick={close}>
              {changed ? "Cerrar" : "Cancelar"}
            </Button>
            <Button onClick={save} loading={saving} disabled={!valid}>
              Guardar
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
