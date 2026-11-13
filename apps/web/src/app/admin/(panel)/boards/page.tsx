import type { BoardVisibility } from "@qqdraw/shared";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BoardsTable } from "@/components/admin/boards-table";
import { BoardsSkeleton } from "@/components/admin/admin-skeletons";
import { PageHeading } from "@/components/admin/page-heading";
import { adminListHref } from "@/lib/admin-href";
import { type AdminSearchParams, positiveInt, single } from "@/lib/admin-params";
import { serverApi } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "Boards — Platform admin",
};

const PAGE_SIZE = 25;

type VisibilityFilterValue = "all" | BoardVisibility;

function readVisibility(value: string): VisibilityFilterValue {
  return value === "public" || value === "private" ? value : "all";
}

async function BoardsData({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  const params = await searchParams;
  const query = single(params.q).trim();
  const requestedPage = positiveInt(single(params.page)) ?? 1;
  const visibility = readVisibility(single(params.visibility));

  const api = await serverApi();
  const result = await api.listAdminBoards({
    query,
    page: requestedPage,
    pageSize: PAGE_SIZE,
    visibility: visibility === "all" ? undefined : visibility,
  });

  const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
  if (requestedPage > lastPage) {
    redirect(
      adminListHref(
        "/admin/boards",
        {
          q: query || undefined,
          visibility: visibility === "all" ? undefined : visibility,
        },
        lastPage,
      ),
    );
  }

  return (
    <BoardsTable result={result} query={query} visibility={visibility} />
  );
}

export default function BoardsPage({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  return (
    <div className="pb-10">
      <PageHeading
        eyebrow="Platform / boards"
        title="Boards"
        description="Every board across the platform, most recently edited first. Search by title or owner, filter by visibility, or remove a board outright."
      />
      <Suspense fallback={<BoardsSkeleton />}>
        <BoardsData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
