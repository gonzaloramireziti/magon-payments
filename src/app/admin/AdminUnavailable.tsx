"use client";

import { Button, Center, Stack, Text, Title } from "@mantine/core";

/** La sesión es válida pero la base no respondió: se reintenta sin volver a loguearse. */
export function AdminUnavailable() {
  return (
    <Center mih="100dvh" p="md">
      <Stack align="center" gap="sm">
        <Title order={2}>No pudimos cargar el panel</Title>
        <Text size="sm" c="dimmed">
          Tu sesión sigue abierta. Probá de nuevo en un momento.
        </Text>
        <Button onClick={() => window.location.reload()}>Reintentar</Button>
      </Stack>
    </Center>
  );
}
