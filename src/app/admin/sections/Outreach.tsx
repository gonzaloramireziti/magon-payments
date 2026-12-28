"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Anchor,
  Badge,
  Button,
  FileButton,
  Group,
  Modal,
  MultiSelect,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  Title,
} from "@mantine/core";
import { IconBrandInstagram, IconBrandWhatsapp, IconMapPin, IconPhone, IconUpload } from "@tabler/icons-react";
import { CHANNEL_LABEL, MAX_DAILY, slimProspect, whatsappUrl, type Channel } from "@/lib/outreach/rules";
import type { Board, Contact } from "@/lib/outreach/service";
import { api, notifyError, notifyOk } from "../lib/api";
import { relative, shortDate } from "../lib/format";
import { StatCard } from "./StatCard";

const URL = "/api/admin/outreach";
const IMPORT_BATCH = 200;
const ICON: Record<Channel, typeof IconPhone> = { whatsapp: IconBrandWhatsapp, instagram: IconBrandInstagram, call: IconPhone };
const COLOR: Record<Channel, string> = { whatsapp: "teal", instagram: "pink", call: "blue" };

type Run = (body: Record<string, unknown>, done?: string) => Promise<boolean>;

/** Abre el chat con el texto listo. Nada se envía solo: lo manda la persona desde WhatsApp o Instagram. */
function openChat(contact: Contact, channel: Channel, message: string) {
  if (channel === "whatsapp") {
    const url = whatsappUrl(contact, message);
    if (url) window.open(url, "_blank", "noopener");
    return;
  }
  // Instagram no deja precargar el texto: se copia para pegarlo.
  navigator.clipboard.writeText(message).then(
    () => notifyOk("Mensaje copiado: pegalo en el chat de Instagram"),
    () => notifyError(new Error("No se pudo copiar. Copialo a mano desde la tarjeta."))
  );
  window.open(`https://www.instagram.com/${contact.ig_handle}/`, "_blank", "noopener");
}

export function OutreachSection({ onOpenProspects }: { onOpenProspects: () => void }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [replying, setReplying] = useState<Contact | null>(null);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    try {
      setBoard(await api<Board>(URL));
    } catch (error) {
      if ((error as { code?: string }).code === "MIGRATION_MISSING") setUnavailable(true);
      else notifyError(error);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run: Run = useCallback(
    async (body, done) => {
      let ok = true;
      try {
        await api(URL, { method: "POST", json: body });
        if (done) notifyOk(done);
      } catch (error) {
        ok = false;
        notifyError(error);
      }
      await load();
      return ok;
    },
    [load]
  );

  async function importFiles(files: File[]) {
    if (!files.length) return;
    setImporting(true);
    const total = { added: 0, updated: 0, skipped: 0 };
    try {
      const items: unknown[] = [];
      for (const file of files) {
        const data: unknown = JSON.parse(await file.text());
        items.push(...(Array.isArray(data) ? data : [data]).map(slimProspect));
      }
      for (let i = 0; i < items.length; i += IMPORT_BATCH) {
        const result = await api<typeof total>(URL, { method: "POST", json: { action: "import", items: items.slice(i, i + IMPORT_BATCH) } });
        total.added += result.added;
        total.updated += result.updated;
        total.skipped += result.skipped;
      }
      notifyOk(`${total.added} nuevos, ${total.updated} actualizados y ${total.skipped} salteados (sin contacto, repetidos o conocidos)`);
    } catch (error) {
      notifyError(error instanceof SyntaxError ? new Error("El archivo no es un JSON de Prospector") : error);
    } finally {
      setImporting(false);
      await load();
    }
  }

  const contacted = board?.stats.reduce((sum, s) => sum + s.contacted, 0) ?? 0;
  const replied = board?.stats.reduce((sum, s) => sum + s.replied, 0) ?? 0;
  const pending = board?.categories.reduce((sum, c) => sum + c.pending, 0) ?? 0;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={1}>Primer contacto</Title>
          <Text size="sm" c="dimmed">
            Los negocios de hoy con el mensaje ya escrito. Abrís el chat, lo retocás si querés y lo enviás vos.
          </Text>
        </div>
        <FileButton onChange={importFiles} accept="application/json,.json" multiple>
          {(props) => (
            <Button {...props} variant="default" leftSection={<IconUpload size={16} />} loading={importing} disabled={unavailable}>
              Importar de Prospector
            </Button>
          )}
        </FileButton>
      </Group>

      {unavailable && <Alert color="yellow">Falta correr la migración 024 (supabase/migrations/024_outreach.sql).</Alert>}

      {board && (
        <>
          <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
            <StatCard label="Para hoy" value={String(board.today.length)} hint={`${board.doneToday} hechos hoy`} color={board.today.length ? "teal" : undefined} />
            <StatCard label="Seguimientos" value={String(board.followups.length)} color={board.followups.length ? "yellow" : undefined} />
            <StatCard label="Interesados" value={contacted ? `${replied} de ${contacted}` : "—"} hint={contacted ? `${Math.round((replied / contacted) * 100)}% de los contactados` : undefined} />
            <StatCard label="En la lista" value={String(pending)} hint="Sin contactar, todos los rubros" />
          </SimpleGrid>

          <SettingsBar board={board} run={run} />

          {board.followups.length > 0 && (
            <Stack gap="sm">
              <Title order={3}>Seguimientos de hoy</Title>
              {board.followups.map((c) => (
                <ContactCard key={c.id} contact={c} followup run={run} onReplied={setReplying} />
              ))}
            </Stack>
          )}

          <Stack gap="sm">
            <Title order={3}>Para contactar hoy</Title>
            {board.today.map((c) => (
              <ContactCard key={c.id} contact={c} run={run} onReplied={setReplying} />
            ))}
            {board.today.length === 0 && (
              <Paper p="xl">
                <Text c="dimmed" ta="center" size="sm">
                  {board.doneToday > 0
                    ? "Listo por hoy."
                    : board.weekend
                      ? "Los fines de semana no se suman contactos nuevos."
                      : pending
                        ? "No quedan negocios en los rubros elegidos. Sumá otro rubro arriba."
                        : "Todavía no hay negocios. Importá los archivos de data/prospects de Prospector."}
                </Text>
              </Paper>
            )}
          </Stack>

          {board.waiting.length > 0 && <Waiting contacts={board.waiting} run={run} onReplied={setReplying} />}
          {board.stats.length > 0 && <Results board={board} />}
        </>
      )}

      <ReplyModal
        contact={replying}
        onClose={() => setReplying(null)}
        onSave={async (values) => {
          if (await run({ action: "replied", id: replying?.id, ...values }, "Pasó a Prospectos")) {
            setReplying(null);
            onOpenProspects();
          }
        }}
      />
    </Stack>
  );
}

function SettingsBar({ board, run }: { board: Board; run: Run }) {
  const { settings } = board;
  const [limit, setLimit] = useState<number | string>(settings.dailyLimit);
  useEffect(() => setLimit(settings.dailyLimit), [settings.dailyLimit]);

  return (
    <Paper p="md">
      <Group align="flex-end" gap="md" wrap="wrap">
        <NumberInput
          label="Por día"
          min={1}
          max={MAX_DAILY}
          allowDecimal={false}
          clampBehavior="strict"
          w={90}
          value={limit}
          onChange={setLimit}
          onBlur={() => {
            if (typeof limit !== "number") setLimit(settings.dailyLimit);
            else if (limit !== settings.dailyLimit) void run({ action: "settings", dailyLimit: limit });
          }}
        />
        <MultiSelect
          label="Rubros"
          placeholder={settings.categories.length ? undefined : "Todos"}
          data={board.categories.map((c) => ({ value: c.name, label: `${c.name} (${c.pending})` }))}
          value={settings.categories}
          onChange={(categories) => void run({ action: "settings", categories })}
          searchable
          clearable
          style={{ flex: 1, minWidth: 260 }}
        />
        <Switch
          label="Avisarme a la mañana"
          checked={settings.notifyMe}
          onChange={(e) => void run({ action: "settings", notifyMe: e.currentTarget.checked })}
          mb={8}
        />
      </Group>
    </Paper>
  );
}

function ContactCard({ contact: c, followup, run, onReplied }: { contact: Contact; followup?: boolean; run: Run; onReplied: (c: Contact) => void }) {
  const main = followup && c.channel ? c.channel : c.main_channel;
  const [message, setMessage] = useState(followup ? c.messages.followup : main === "call" ? c.messages.call : c.messages.first);
  const [busy, setBusy] = useState(false);
  // Un fijo también puede tener WhatsApp: queda como segunda opción.
  const available: Channel[] = [...(c.phone_key ? (["whatsapp"] as const) : []), ...(c.ig_handle ? (["instagram"] as const) : [])];
  const others = available.filter((channel) => channel !== main);

  async function act(body: Record<string, unknown>, done?: string) {
    setBusy(true);
    await run({ id: c.id, ...body }, done);
    setBusy(false);
  }

  function contact(channel: Channel) {
    if (channel !== "call") openChat(c, channel, message);
    void act(followup ? { action: "followedUp" } : { action: "contacted", channel }, followup ? "Seguimiento anotado" : "Anotado. Si no lo enviaste, podés deshacerlo abajo.");
  }

  const MainIcon = ICON[main];
  return (
    <Paper p="md" withBorder>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
        <div>
          <Group gap="xs">
            <Text fw={600}>{c.name}</Text>
            <Badge variant="light" color="gray">
              {c.category}
            </Badge>
          </Group>
          <Group gap="sm" mt={2}>
            <Text size="sm" c="dimmed">
              {[c.city, c.rating !== null && c.reviews ? `★ ${c.rating} (${c.reviews})` : null, followup && c.contacted_at ? `contactado ${relative(c.contacted_at)}` : null]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            {c.phone && (
              <Anchor size="sm" href={`tel:+54${c.is_mobile ? "9" : ""}${c.phone_key}`}>
                {c.phone}
              </Anchor>
            )}
            <Anchor size="sm" href={c.maps_url} target="_blank" rel="noreferrer">
              <Group gap={4}>
                <IconMapPin size={14} /> Ver en Google
              </Group>
            </Anchor>
          </Group>
        </div>
        {c.source_date && (
          <Text size="xs" c="dimmed">
            Datos del {shortDate(c.source_date)}
          </Text>
        )}
      </Group>

      <Textarea
        mt="sm"
        aria-label={main === "call" ? "Qué decir en la llamada" : "Mensaje"}
        description={main === "call" ? "Es un teléfono fijo: guion para la llamada" : undefined}
        autosize
        minRows={2}
        value={message}
        onChange={(e) => setMessage(e.currentTarget.value)}
      />

      <Group justify="space-between" mt="sm" gap="xs">
        <Group gap="xs">
          <Button size="sm" color={COLOR[main]} leftSection={<MainIcon size={16} />} loading={busy} onClick={() => contact(main)}>
            {main === "call" ? "Ya llamé" : main === "instagram" ? "Copiar y abrir Instagram" : "Abrir WhatsApp"}
          </Button>
          {others.map((channel) => (
            <Button key={channel} size="sm" variant="default" disabled={busy} onClick={() => contact(channel)}>
              {channel === "whatsapp" && !c.is_mobile ? "Probar WhatsApp" : CHANNEL_LABEL[channel]}
            </Button>
          ))}
        </Group>
        <Group gap="xs">
          {followup && (
            <Button size="sm" variant="light" disabled={busy} onClick={() => onReplied(c)}>
              Contestó
            </Button>
          )}
          <Button size="sm" variant="subtle" color="gray" disabled={busy} onClick={() => act({ action: "outcome", status: followup ? "not_interested" : "discarded" })}>
            {followup ? "No le interesa" : "Descartar"}
          </Button>
        </Group>
      </Group>
    </Paper>
  );
}

function Waiting({ contacts, run, onReplied }: { contacts: Contact[]; run: Run; onReplied: (c: Contact) => void }) {
  async function copyReply(c: Contact) {
    try {
      await navigator.clipboard.writeText(c.messages.reply);
      notifyOk("Respuesta copiada");
    } catch {
      notifyError(new Error("No se pudo copiar"));
    }
  }

  return (
    <Paper p="md">
      <Title order={3} mb="sm">
        Esperando respuesta
      </Title>
      <Table.ScrollContainer minWidth={760}>
        <Table verticalSpacing="xs">
          <Table.Tbody>
            {contacts.map((c) => (
              <Table.Tr key={c.id}>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {c.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {[c.category, c.city].filter(Boolean).join(" · ")}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">
                    {c.channel ? CHANNEL_LABEL[c.channel] : ""} {c.contacted_at ? relative(c.contacted_at) : ""}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {c.followup_at ? `Seguimiento hecho ${relative(c.followup_at)}` : c.followup_on ? `Seguimiento el ${shortDate(c.followup_on)}` : ""}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" justify="flex-end" wrap="nowrap">
                    {!c.followup_at && (
                      <Button size="xs" variant="subtle" color="gray" onClick={() => run({ action: "outcome", id: c.id, status: "pending" })}>
                        Deshacer
                      </Button>
                    )}
                    <Button size="xs" variant="subtle" color="gray" onClick={() => run({ action: "outcome", id: c.id, status: "not_interested" })}>
                      No le interesa
                    </Button>
                    <Button size="xs" variant="default" onClick={() => copyReply(c)}>
                      Copiar respuesta
                    </Button>
                    <Button size="xs" variant="light" onClick={() => onReplied(c)}>
                      Contestó
                    </Button>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}

function Results({ board }: { board: Board }) {
  return (
    <Paper p="md">
      <Title order={3} mb="sm">
        Resultados por rubro
      </Title>
      <Table.ScrollContainer minWidth={520}>
        <Table verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Rubro</Table.Th>
              <Table.Th>Contactados</Table.Th>
              <Table.Th>Interesados</Table.Th>
              <Table.Th>Dijeron que no</Table.Th>
              <Table.Th>Sin respuesta</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {board.stats.map((s) => (
              <Table.Tr key={s.category}>
                <Table.Td>{s.category}</Table.Td>
                <Table.Td>{s.contacted}</Table.Td>
                <Table.Td>
                  {s.replied} ({Math.round((s.replied / s.contacted) * 100)}%)
                </Table.Td>
                <Table.Td>{s.notInterested}</Table.Td>
                <Table.Td>{s.noReply}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}

function ReplyModal({
  contact,
  onClose,
  onSave,
}: {
  contact: Contact | null;
  onClose: () => void;
  onSave: (values: { notes: string; interestLevel: string | null }) => Promise<void>;
}) {
  const [notes, setNotes] = useState("");
  const [interest, setInterest] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNotes("");
    setInterest(null);
  }, [contact?.id]);

  return (
    <Modal opened={!!contact} onClose={onClose} title={contact ? `${contact.name} contestó` : ""} centered>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          Pasa a Prospectos para que sigas la charla desde ahí.
        </Text>
        <Textarea label="Qué respondió" autosize minRows={2} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} />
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
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={saving}
            onClick={async () => {
              setSaving(true);
              await onSave({ notes, interestLevel: interest });
              setSaving(false);
            }}
          >
            Pasar a Prospectos
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
