"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Button,
  Group,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { IconFileTypePdf, IconPlus, IconTrash } from "@tabler/icons-react";
import { api, notifyError, notifyOk } from "../lib/api";
import type { Prospect } from "./Prospects";
import type { ProspectMeeting } from "./ProspectMeetings";
import { MAX_POINT_LENGTH, MAX_POINTS, QUOTE_CURRENCIES } from "@/lib/quotes/rules";

type ClientOption = { id: string; name: string; active?: boolean; currency?: string };
type RecipientType = "prospect" | "client";

// Valor del NumberInput: número finito o vacío (lo que no se pudo leer queda vacío).
function priceValue(v: string | number): number | "" {
  const n = typeof v === "number" ? v : Number(v);
  return v === "" || !Number.isFinite(n) ? "" : n;
}

const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" });

/**
 * Generador de presupuestos: para un potencial cliente (prospecto, opcionalmente una de sus
 * reuniones) o un cliente existente. Descarga el PDF con el formato de la factura; no se guarda.
 */
export function QuotesSection({ clients }: { clients: ClientOption[] }) {
  const [type, setType] = useState<RecipientType>("prospect");
  const [prospects, setProspects] = useState<Prospect[] | null>(null);
  const [prospectId, setProspectId] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<ProspectMeeting[]>([]);
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [points, setPoints] = useState<string[]>([""]);
  const [currency, setCurrency] = useState<string>("ARS");
  const [developmentPrice, setDevelopmentPrice] = useState<number | "">("");
  const [monthlyPrice, setMonthlyPrice] = useState<number | "">("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ prospects: Prospect[] }>("/api/admin/prospects")
      .then((data) => setProspects(data.prospects))
      .catch((error) => {
        setProspects([]);
        notifyError(error);
      });
  }, []);

  // Las reuniones del prospecto elegido.
  useEffect(() => {
    setMeetings([]);
    setMeetingId(null);
    if (!prospectId) return;
    let cancelled = false;
    api<{ meetings: ProspectMeeting[] }>(`/api/admin/prospects?meetings=${encodeURIComponent(prospectId)}`)
      .then((data) => {
        if (!cancelled) setMeetings(data.meetings);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [prospectId]);

  const prospect = prospects?.find((p) => p.id === prospectId) ?? null;
  const prospectOptions = useMemo(
    () => (prospects ?? []).map((p) => ({ value: p.id, label: `${p.name} — ${p.project_title}` })),
    [prospects]
  );
  const clientOptions = useMemo(
    () => clients.filter((c) => c.active !== false).map((c) => ({ value: c.id, label: c.name })),
    [clients]
  );
  const meetingOptions = meetings.map((m) => ({ value: m.id, label: `${dateTime.format(new Date(m.due_at))} · ${m.title}` }));

  const pickClient = (id: string | null) => {
    setClientId(id);
    const currencyOf = clients.find((c) => c.id === id)?.currency;
    if (currencyOf === "ARS" || currencyOf === "USD") setCurrency(currencyOf);
  };

  const filledPoints = points.map((p) => p.trim()).filter(Boolean);
  const recipientReady = type === "prospect" ? !!prospectId : !!clientId;
  const canGenerate = recipientReady && filledPoints.length > 0 && typeof monthlyPrice === "number" && monthlyPrice > 0;

  const generate = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/admin/quotes", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recipient: type === "prospect" ? { type, prospectId, meetingId } : { type, clientId },
          title,
          points: filledPoints,
          currency,
          developmentPrice: developmentPrice === "" ? null : developmentPrice,
          monthlyPrice,
        }),
      });
      if (!response.ok) {
        if (response.status === 401) window.location.reload();
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? `Error ${response.status}`);
      }
      const blob = await response.blob();
      const filename = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "Presupuesto.pdf";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notifyOk("Presupuesto generado");
    } catch (error) {
      notifyError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <div>
        <Title order={1}>Presupuestos</Title>
        <Text size="sm" c="dimmed">
          Para un prospecto (o una de sus reuniones) o un cliente existente. Se descarga en PDF con el formato de la factura.
        </Text>
      </div>

      <Paper p="md">
        <Stack gap="md">
          <SegmentedControl
            value={type}
            onChange={(v) => setType(v as RecipientType)}
            data={[
              { value: "prospect", label: "Prospecto o reunión" },
              { value: "client", label: "Cliente existente" },
            ]}
          />

          {type === "prospect" ? (
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Select
                label="Prospecto"
                placeholder={prospects === null ? "Cargando…" : "Elegí el prospecto"}
                data={prospectOptions}
                value={prospectId}
                onChange={setProspectId}
                searchable
                required
                nothingFoundMessage="Sin prospectos"
              />
              <Select
                label="Reunión (opcional)"
                placeholder={!prospectId ? "Primero elegí el prospecto" : meetings.length ? "Elegí la reunión" : "Sin reuniones"}
                data={meetingOptions}
                value={meetingId}
                onChange={setMeetingId}
                disabled={!prospectId || meetings.length === 0}
                clearable
              />
            </SimpleGrid>
          ) : (
            <Select
              label="Cliente"
              placeholder="Elegí el cliente"
              data={clientOptions}
              value={clientId}
              onChange={pickClient}
              searchable
              required
              nothingFoundMessage="Sin clientes"
            />
          )}

          <TextInput
            label="Proyecto o título (opcional)"
            placeholder={type === "prospect" && prospect ? prospect.project_title : "Ej.: Sistema de turnos online"}
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
            maxLength={200}
          />

          <Stack gap="xs">
            <Text size="sm" fw={500}>
              Puntos a considerar
            </Text>
            {points.map((point, i) => (
              <Group key={i} align="flex-start" wrap="nowrap">
                <Textarea
                  style={{ flex: 1 }}
                  autosize
                  minRows={1}
                  maxLength={MAX_POINT_LENGTH}
                  placeholder={`Punto ${i + 1}`}
                  aria-label={`Punto ${i + 1}`}
                  value={point}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setPoints((all) => all.map((p, j) => (j === i ? value : p)));
                  }}
                />
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  mt={6}
                  aria-label={`Quitar punto ${i + 1}`}
                  disabled={points.length === 1}
                  onClick={() => setPoints((all) => all.filter((_, j) => j !== i))}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            ))}
            <Group>
              <Button
                variant="light"
                size="xs"
                leftSection={<IconPlus size={14} />}
                disabled={points.length >= MAX_POINTS}
                onClick={() => setPoints((all) => [...all, ""])}
              >
                Agregar punto
              </Button>
            </Group>
          </Stack>

          <SimpleGrid cols={{ base: 1, sm: 3 }}>
            <Select
              label="Moneda"
              data={[...QUOTE_CURRENCIES]}
              value={currency}
              onChange={(v) => setCurrency(v ?? "ARS")}
              allowDeselect={false}
            />
            <NumberInput
              label="Precio de desarrollo (opcional)"
              description="Pago único"
              min={0}
              decimalScale={2}
              thousandSeparator="."
              decimalSeparator=","
              value={developmentPrice}
              allowNegative={false}
              onChange={(v) => setDevelopmentPrice(priceValue(v))}
            />
            <NumberInput
              label="Precio mensual"
              description="Abono por mes"
              required
              min={0}
              decimalScale={2}
              thousandSeparator="."
              decimalSeparator=","
              value={monthlyPrice}
              allowNegative={false}
              onChange={(v) => setMonthlyPrice(priceValue(v))}
            />
          </SimpleGrid>

          <Group justify="flex-end">
            <Button leftSection={<IconFileTypePdf size={16} />} onClick={generate} loading={busy} disabled={!canGenerate}>
              Generar PDF
            </Button>
          </Group>
        </Stack>
      </Paper>
    </Stack>
  );
}
