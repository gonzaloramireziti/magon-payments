"use client";

import { useCallback, useEffect, useState } from "react";
import { ActionIcon, Anchor, Badge, Button, Group, Paper, SegmentedControl, Stack, Text, Textarea, TextInput, Tooltip } from "@mantine/core";
import { IconCalendarPlus, IconCheck, IconMapPin, IconPencil, IconTrash, IconVideo } from "@tabler/icons-react";
import { api, notifyError } from "../lib/api";
import { todayLocal } from "../lib/time";
import { mapsUrl, PLATFORM_LABEL, type MeetingMode, type MeetingPlatform } from "@/lib/agenda/meeting";

export type ProspectMeeting = {
  id: string;
  title: string;
  due_at: string;
  notes: string | null;
  done_at: string | null;
  user_id: string;
  user_name: string | null;
  meeting_mode: MeetingMode | null;
  location: string | null;
  platform: MeetingPlatform | null;
  meeting_url: string | null;
};

const PLATFORMS = (Object.keys(PLATFORM_LABEL) as MeetingPlatform[]).map((value) => ({ value, label: PLATFORM_LABEL[value] }));

function localParts(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

export function meetingWhen(iso: string): string {
  const { date } = localParts(iso);
  const time = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  if (date === todayLocal()) return `Hoy ${time}`;
  if (date === todayLocal(1)) return `Mañana ${time}`;
  if (date === todayLocal(-1)) return `Ayer ${time}`;
  return `${new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", month: "numeric" }).format(new Date(iso))} ${time}`;
}

/** Dónde es la reunión, con link a Maps o a la videollamada cuando hay. */
export function MeetingPlace({ meeting }: { meeting: Pick<ProspectMeeting, "meeting_mode" | "location" | "platform" | "meeting_url"> }) {
  if (meeting.meeting_mode === "in_person") {
    return (
      <Group gap={4} wrap="nowrap">
        <IconMapPin size={14} />
        {meeting.location ? (
          <Anchor size="xs" href={mapsUrl(meeting.location)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            {meeting.location}
          </Anchor>
        ) : (
          <Text size="xs">Presencial</Text>
        )}
      </Group>
    );
  }
  if (meeting.meeting_mode === "virtual" && meeting.platform) {
    return (
      <Group gap={4} wrap="nowrap">
        <IconVideo size={14} />
        <Text size="xs">{PLATFORM_LABEL[meeting.platform]}</Text>
        {meeting.meeting_url && (
          <Anchor size="xs" href={meeting.meeting_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            Abrir link
          </Anchor>
        )}
      </Group>
    );
  }
  return null;
}

/** Reuniones de un prospecto: se agendan acá y quedan en la agenda (Mi día) de quien las carga. */
export function ProspectMeetings({
  prospectId,
  startAdding = false,
  onChange,
}: {
  prospectId: string;
  startAdding?: boolean;
  /** Avisa que cambiaron las reuniones (para refrescar la «próxima reunión» de la lista). */
  onChange?: () => void;
}) {
  const [meetings, setMeetings] = useState<ProspectMeeting[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [editing, setEditing] = useState<Partial<ProspectMeeting> | null>(startAdding ? {} : null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ meetings: ProspectMeeting[] }>(`/api/admin/prospects?meetings=${encodeURIComponent(prospectId)}`);
      setMeetings(data.meetings);
    } catch (error) {
      if ((error as { code?: string }).code === "MIGRATION_MISSING") setUnavailable(true);
      else notifyError(error);
      setMeetings([]);
    }
  }, [prospectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleDone(meeting: ProspectMeeting) {
    try {
      await api("/api/admin/prospects", { method: "POST", json: { meeting: { id: meeting.id, done: !meeting.done_at } } });
      onChange?.();
      void load();
    } catch (error) {
      notifyError(error);
    }
  }

  async function remove(meeting: ProspectMeeting) {
    if (!window.confirm(`¿Borrar la reunión de ${meetingWhen(meeting.due_at)}?`)) return;
    try {
      await api(`/api/admin/prospects?meeting=${encodeURIComponent(meeting.id)}`, { method: "DELETE" });
      onChange?.();
      void load();
    } catch (error) {
      notifyError(error);
    }
  }

  if (unavailable) {
    return (
      <Text size="sm" c="dimmed">
        Para agendar reuniones falta correr la migración 017 (supabase/migrations/017_prospect_meetings.sql).
      </Text>
    );
  }

  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <Text fw={600} size="sm">
          Reuniones
        </Text>
        {!editing && (
          <Button size="xs" variant="light" leftSection={<IconCalendarPlus size={14} />} onClick={() => setEditing({})}>
            Agendar reunión
          </Button>
        )}
      </Group>

      {editing && (
        <MeetingForm
          prospectId={prospectId}
          meeting={editing}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChange?.();
            void load();
          }}
        />
      )}

      {meetings && meetings.length === 0 && !editing && (
        <Text size="xs" c="dimmed">
          Sin reuniones. Al agendar una te llega el aviso a la hora y aparece en Mi día.
        </Text>
      )}
      {(meetings ?? []).map((m) => {
        const past = new Date(m.due_at).getTime() < Date.now();
        return (
          <Paper key={m.id} p="xs" withBorder opacity={m.done_at ? 0.6 : 1}>
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <div>
                <Group gap={6}>
                  <Text size="sm" fw={600} c={past && !m.done_at ? "red" : undefined}>
                    {meetingWhen(m.due_at)}
                  </Text>
                  {m.done_at && (
                    <Badge size="xs" color="teal" variant="light">
                      Hecha
                    </Badge>
                  )}
                  {m.user_name && (
                    <Text size="xs" c="dimmed">
                      · {m.user_name}
                    </Text>
                  )}
                </Group>
                <MeetingPlace meeting={m} />
                {m.notes && (
                  <Text size="xs" c="dimmed" mt={2} style={{ whiteSpace: "pre-wrap" }}>
                    {m.notes}
                  </Text>
                )}
              </div>
              <Group gap={2} wrap="nowrap">
                <Tooltip label={m.done_at ? "Marcar pendiente" : "Marcar hecha"}>
                  <ActionIcon size="sm" variant="subtle" color={m.done_at ? "gray" : "teal"} onClick={() => void toggleDone(m)}>
                    <IconCheck size={14} />
                  </ActionIcon>
                </Tooltip>
                <ActionIcon size="sm" variant="subtle" color="gray" onClick={() => setEditing(m)} aria-label="Editar">
                  <IconPencil size={14} />
                </ActionIcon>
                <ActionIcon size="sm" variant="subtle" color="red" onClick={() => void remove(m)} aria-label="Borrar">
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
            </Group>
          </Paper>
        );
      })}
    </Stack>
  );
}

function MeetingForm({
  prospectId,
  meeting,
  onCancel,
  onSaved,
}: {
  prospectId: string;
  meeting: Partial<ProspectMeeting>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const initial = meeting.due_at ? localParts(meeting.due_at) : { date: todayLocal(1), time: "10:00" };
  const [mode, setMode] = useState<MeetingMode>(meeting.meeting_mode ?? "virtual");
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [location, setLocation] = useState(meeting.location ?? "");
  const [platform, setPlatform] = useState<MeetingPlatform | null>(meeting.platform ?? null);
  const [url, setUrl] = useState(meeting.meeting_url ?? "");
  const [notes, setNotes] = useState(meeting.notes ?? "");
  const [saving, setSaving] = useState(false);

  const valid = date && time && (mode === "in_person" || platform);

  async function save() {
    setSaving(true);
    try {
      await api("/api/admin/prospects", {
        method: "POST",
        json: {
          meeting: {
            ...(meeting.id ? { id: meeting.id } : { prospectId }),
            // Fecha y hora locales del navegador → ISO con zona.
            dueAt: new Date(`${date}T${time}:00`).toISOString(),
            meetingMode: mode,
            location,
            platform,
            meetingUrl: url,
            notes,
          },
        },
      });
      onSaved();
    } catch (error) {
      notifyError(error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Paper p="sm" withBorder bg="light-dark(var(--mantine-color-gray-0), var(--mantine-color-dark-6))">
      <Stack gap="xs">
        <SegmentedControl
          fullWidth
          value={mode}
          onChange={(v) => setMode(v as MeetingMode)}
          data={[
            { value: "virtual", label: "Virtual" },
            { value: "in_person", label: "Presencial" },
          ]}
        />
        <Group grow>
          <TextInput label="Día" type="date" withAsterisk value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          <TextInput label="Hora" type="time" withAsterisk value={time} onChange={(e) => setTime(e.currentTarget.value)} />
        </Group>
        {mode === "in_person" ? (
          <TextInput
            label="Dirección"
            description="Opcional"
            placeholder="Av. Corrientes 1234, CABA"
            value={location}
            onChange={(e) => setLocation(e.currentTarget.value)}
          />
        ) : (
          <>
            <div>
              <Text size="sm" fw={500} mb={4}>
                Plataforma{" "}
                <Text span c="red">
                  *
                </Text>
              </Text>
              <SegmentedControl fullWidth value={platform ?? ""} onChange={(v) => setPlatform(v as MeetingPlatform)} data={PLATFORMS} />
            </div>
            <TextInput
              label="Link"
              description="Opcional"
              placeholder="https://meet.google.com/…"
              value={url}
              onChange={(e) => setUrl(e.currentTarget.value)}
            />
          </>
        )}
        <Textarea label="Notas" description="Opcional" autosize minRows={2} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} />
        <Group justify="flex-end" gap="xs">
          <Button size="xs" variant="default" onClick={onCancel}>
            Cancelar
          </Button>
          <Button size="xs" onClick={save} loading={saving} disabled={!valid}>
            {meeting.id ? "Guardar reunión" : "Agendar"}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
