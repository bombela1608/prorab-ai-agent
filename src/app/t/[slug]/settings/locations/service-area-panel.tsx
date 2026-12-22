"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { ServiceAreaSaveDocument } from "@/generated/graphql/staff";
import { useRunChange } from "@/ui/data/client";
import { areaOf, codesOfOthers, type AreaRow } from "./postal-codes";
import { ServiceAreaForm, type ServiceAreaSaveRequest } from "./service-area-form";

/** The postal codes of the chosen location, saved with serviceAreaSave (PILOT-F8.3, #454). */
export function ServiceAreaPanel({ location, country, areas }: { location: { id: string; name: string }; country: string; areas: readonly AreaRow[] }) {
  const run = useRunChange();
  const router = useRouter();
  const area = useMemo(() => areaOf(areas, location.id), [areas, location.id]);
  const takenBy = useMemo(() => codesOfOthers(areas, location.id), [areas, location.id]);
  const save = useCallback((request: ServiceAreaSaveRequest, key: string) => run(ServiceAreaSaveDocument, request, "serviceAreaSave", key), [run]);
  return <ServiceAreaForm key={`${location.id}:${area?.id ?? "new"}:${area?.version ?? 0}`} location={location} country={country} area={area} takenBy={takenBy} save={save} onSaved={() => router.refresh()} />;
}
