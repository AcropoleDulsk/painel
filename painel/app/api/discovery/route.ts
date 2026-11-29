const identity = {
  service: "paineldigital",
  protocolVersion: 1,
  name: "Painel Digital",
} as const;

export const dynamic = "force-static";

export async function GET() {
  return Response.json(identity, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
