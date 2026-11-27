"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Divider,
  Group,
  Modal,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { IconInfoCircle, IconPlus, IconTrash } from "@tabler/icons-react";
import { api, notifyError, notifyOk } from "../lib/api";
import { money } from "../lib/format";

type Concept = { id: string; name: string; unit_amount: number; currency: string; active: boolean };
type Extra = {
  id: string;
  description: string;
  quantity: number;
  unit_amount: number;
  currency: string;
  exchange_rate: number | null;
  amount: number;
  created_by_name: string | null;
};
type Data = { concepts: Concept[]; extras: Extra[]; invoiceStatus: string | null; currency: string; usdRate: number };

const CURRENCIES = [
  { value: "USD", label: "USD" },
  { value: "ARS", label: "ARS" },
];
const OTHER = "__other";

// Mes en curso (YYYY-MM): es el que se factura el 1 del mes que viene.
function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function convertPreview(total: number, from: string, to: string, rate: number): number | null {
  if (from === to) return total;
  if (!(rate > 0)) return null;
  if (from === "USD" && to === "ARS") return total * rate;
  if (from === "ARS" && to === "USD") return total / rate;
  return null;
}

export function ClientExtrasModal({
  client,
  onClose,
  onChanged,
}: {
  client: { id: string; name: string; monthly_amount: number | string; currency: string };
  onClose: () => void;
  onChanged: () => void;
}) {
  const [period, setPeriod] = useState(currentMonth());
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Formulario de carga
  const [conceptId, setConceptId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState<number | string>(1);
  const [description, setDescription] = useState("");
  const [unitAmount, setUnitAmount] = useState<number | string>("");
  const [currency, setCurrency] = useState<string>("USD");

  // Nuevo concepto
  const [newName, setNewName] = useState("");
  const [newAmount, setNewAmount] = useState<number | string>("");
  const [newCurrency, setNewCurrency] = useState<string>("USD");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<Data>(
        `/api/admin/billing/extras?clientId=${encodeURIComponent(client.id)}&period=${period}`
      );
      setData(result);
      setConceptId((current) => {
        const active = result.concepts.filter((c) => c.active);
        if (current && (current === OTHER || active.some((c) => c.id === current))) return current;
        return active[0]?.id ?? OTHER;
      });
    } catch (error) {
      notifyError(error);
    } finally {
      setLoading(false);
    }
  }, [client.id, period]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeConcepts = useMemo(() => (data?.concepts ?? []).filter((c) => c.active), [data]);
  const selected = activeConcepts.find((c) => c.id === conceptId) ?? null;
  const locked = data?.invoiceStatus === "paid" || data?.invoiceStatus === "canceled";
  const clientCurrency = data?.currency ?? client.currency;
  const extrasTotal = (data?.extras ?? []).reduce((acc, e) => acc + Number(e.amount), 0);
  const base = Number(client.monthly_amount) || 0;

  const qty = Number(quantity) || 0;
  const lineUnit = selected ? selected.unit_amount : Number(unitAmount) || 0;
  const lineCurrency = selected ? selected.currency : currency;
  const preview = convertPreview(qty * lineUnit, lineCurrency, clientCurrency, data?.usdRate ?? 0);

  async function add() {
    setSaving(true);
    try {
      await api("/api/admin/billing/extras", {
        method: "POST",
        json: selected
          ? { clientId: client.id, period, quantity: qty, conceptId: selected.id }
          : { clientId: client.id, period, quantity: qty, description, unitAmount: Number(unitAmount), currency },
      });
      notifyOk("Extra cargado");
      setQuantity(1);
      setDescription("");
      setUnitAmount("");
      await load();
      onChanged();
    } catch (error) {
      notifyError(error);
    } finally {
      setSaving(false);
    }
  }

  async function removeExtra(extra: Extra) {
    if (!window.confirm(`¿Quitar «${extra.description}» de la factura?`)) return;
    try {
      await api(`/api/admin/billing/extras?extraId=${encodeURIComponent(extra.id)}`, { method: "DELETE" });
      await load();
      onChanged();
    } catch (error) {
      notifyError(error);
    }
  }

  async function addConcept() {
    try {
      const { concept } = await api<{ concept: Concept }>("/api/admin/billing/extras", {
        method: "POST",
        json: { type: "concept", clientId: client.id, name: newName, unitAmount: Number(newAmount), currency: newCurrency },
      });
      setNewName("");
      setNewAmount("");
      setConceptId(concept.id);
      await load();
    } catch (error) {
      notifyError(error);
    }
  }

  async function removeConcept(concept: Concept) {
    if (!window.confirm(`¿Borrar el concepto «${concept.name}»? Lo ya cargado en las facturas se conserva.`)) return;
    try {
      await api(`/api/admin/billing/extras?conceptId=${encodeURIComponent(concept.id)}`, { method: "DELETE" });
      await load();
    } catch (error) {
      notifyError(error);
    }
  }

  const canAdd =
    !locked && qty > 0 && (selected !== null || (description.trim() !== "" && Number(unitAmount) >= 0 && unitAmount !== ""));

  return (
    <Modal opened onClose={onClose} title={`Extras del mes · ${client.name}`} size="lg">
      <Stack gap="md">
        <Group align="flex-end" justify="space-between">
          <TextInput
            label="Mes del servicio"
            description="Se factura el 1 del mes siguiente"
            type="month"
            value={period}
            onChange={(e) => e.currentTarget.value && setPeriod(e.currentTarget.value)}
            w={220}
          />
          {data && data.usdRate > 0 && (
            <Text size="xs" c="dimmed">
              Cotización USD hoy: {money(data.usdRate, "ARS")}
            </Text>
          )}
        </Group>

        {locked && (
          <Alert color="yellow" icon={<IconInfoCircle size={16} />}>
            La factura de este mes ya está {data?.invoiceStatus === "paid" ? "paga" : "anulada"}: los extras no se pueden
            modificar. Cargalos en el mes siguiente.
          </Alert>
        )}

        <Table verticalSpacing={6}>
          <Table.Tbody>
            <Table.Tr>
              <Table.Td>
                <Text size="sm">Abono mensual</Text>
              </Table.Td>
              <Table.Td ta="right">
                <Text size="sm">{money(base, clientCurrency)}</Text>
              </Table.Td>
              <Table.Td w={36} />
            </Table.Tr>
            {(data?.extras ?? []).map((extra) => (
              <Table.Tr key={extra.id}>
                <Table.Td>
                  <Text size="sm">
                    {extra.description} × {extra.quantity}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {money(extra.unit_amount, extra.currency)} c/u
                    {extra.exchange_rate ? ` · cotización ${money(extra.exchange_rate, "ARS")}` : ""}
                    {extra.created_by_name ? ` · cargó ${extra.created_by_name}` : ""}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="sm">{money(Number(extra.amount), clientCurrency)}</Text>
                </Table.Td>
                <Table.Td>
                  {!locked && (
                    <ActionIcon variant="subtle" color="red" aria-label="Quitar" onClick={() => void removeExtra(extra)}>
                      <IconTrash size={14} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
            <Table.Tr>
              <Table.Td>
                <Text size="sm" fw={700}>
                  Total del mes
                </Text>
              </Table.Td>
              <Table.Td ta="right">
                <Text size="sm" fw={700}>
                  {money(base + extrasTotal, clientCurrency)}
                </Text>
              </Table.Td>
              <Table.Td />
            </Table.Tr>
          </Table.Tbody>
        </Table>
        {!loading && (data?.extras.length ?? 0) === 0 && (
          <Text size="xs" c="dimmed">
            Sin extras cargados en este mes.
          </Text>
        )}

        {!locked && (
          <>
            <Divider label="Cargar extra" labelPosition="left" />
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Select
                label="Concepto"
                data={[
                  ...activeConcepts.map((c) => ({
                    value: c.id,
                    label: `${c.name} · ${money(c.unit_amount, c.currency)} c/u`,
                  })),
                  { value: OTHER, label: "Otro (monto libre)" },
                ]}
                value={conceptId}
                onChange={setConceptId}
                allowDeselect={false}
              />
              <NumberInput label="Cantidad" min={0.01} decimalScale={2} value={quantity} onChange={setQuantity} />
            </SimpleGrid>
            {!selected && (
              <SimpleGrid cols={{ base: 1, sm: 3 }}>
                <TextInput
                  label="Descripción"
                  placeholder="Ej: Diseño de flyer"
                  value={description}
                  onChange={(e) => setDescription(e.currentTarget.value)}
                />
                <NumberInput label="Monto c/u" min={0} decimalScale={2} value={unitAmount} onChange={setUnitAmount} />
                <Select label="Moneda" data={CURRENCIES} value={currency} onChange={(v) => v && setCurrency(v)} allowDeselect={false} />
              </SimpleGrid>
            )}
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                {qty > 0 && lineUnit > 0
                  ? preview === null
                    ? "No hay cotización para convertir"
                    : `Suma ${money(preview, clientCurrency)} a la factura` +
                      (lineCurrency !== clientCurrency ? " (con la cotización de hoy, queda fija)" : "")
                  : ""}
              </Text>
              <Button leftSection={<IconPlus size={14} />} onClick={() => void add()} loading={saving} disabled={!canAdd}>
                Agregar a la factura
              </Button>
            </Group>
          </>
        )}

        <Divider label="Conceptos de este cliente" labelPosition="left" />
        <Stack gap={4}>
          {(data?.concepts ?? []).map((concept) => (
            <Group key={concept.id} justify="space-between">
              <Group gap={6}>
                <Text size="sm">{concept.name}</Text>
                <Badge size="xs" variant="light">
                  {money(concept.unit_amount, concept.currency)} c/u
                </Badge>
              </Group>
              <Tooltip label="Borrar concepto">
                <ActionIcon variant="subtle" color="gray" aria-label="Borrar concepto" onClick={() => void removeConcept(concept)}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Tooltip>
            </Group>
          ))}
          {(data?.concepts.length ?? 0) === 0 && (
            <Text size="xs" c="dimmed">
              Creá un concepto (ej: «Sorteo», US$ 300) para cargar solo la cantidad cada mes.
            </Text>
          )}
        </Stack>
        <SimpleGrid cols={{ base: 1, sm: 4 }} style={{ alignItems: "end" }}>
          <TextInput label="Nuevo concepto" placeholder="Sorteo" value={newName} onChange={(e) => setNewName(e.currentTarget.value)} />
          <NumberInput label="Precio c/u" min={0} decimalScale={2} value={newAmount} onChange={setNewAmount} />
          <Select label="Moneda" data={CURRENCIES} value={newCurrency} onChange={(v) => v && setNewCurrency(v)} allowDeselect={false} />
          <Button variant="light" onClick={() => void addConcept()} disabled={!newName.trim() || newAmount === ""}>
            Crear
          </Button>
        </SimpleGrid>
      </Stack>
    </Modal>
  );
}
