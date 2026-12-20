import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DataTable, type Column } from "./data-table";

interface Row {
  id: string;
  name: string;
  job: string | null;
}

const columns: Column<Row>[] = [
  { key: "name", header: "Name", primary: true, cell: (row) => row.name },
  { key: "job", header: "Job", cell: (row) => row.job ?? "—", isEmpty: (row) => !row.job },
];

function render(rows: Row[]) {
  return renderToStaticMarkup(createElement(DataTable<Row>, { caption: "Orders", columns, rows, empty: null }));
}

/** The cards on phones: the list after the table. */
function cards(html: string) {
  return html.slice(html.indexOf("<ul"));
}

describe("DataTable", () => {
  it("leaves an empty value out of the card on phones, so it does not show a term with only a dash (#357)", () => {
    const html = render([{ id: "1", name: "SO-1", job: null }]);
    expect(cards(html)).not.toContain(">Job<");
    expect(cards(html)).not.toContain("—");
  });

  it("keeps the value on the card when there is one", () => {
    expect(cards(render([{ id: "1", name: "SO-1", job: "Kitchen sink" }]))).toContain(">Job<");
  });

  it("keeps the dash in the table, where the columns line up", () => {
    const html = render([{ id: "1", name: "SO-1", job: null }]);
    expect(html.slice(0, html.indexOf("<ul"))).toContain("—");
  });
});
