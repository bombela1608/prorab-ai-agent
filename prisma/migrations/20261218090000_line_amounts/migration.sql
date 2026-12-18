-- Signs of quantities and prices: docs/data-model/06-orders-and-scheduling.md and 07-finance.md. The commands already
-- refuse these values; the database now refuses them too, so a defect or a script cannot write a negative bill.
-- Prisma does not model check constraints, so they are written by hand.

ALTER TABLE order_line ADD CONSTRAINT line_amounts CHECK (quantity > 0 AND unit_price >= 0 AND discount BETWEEN 0 AND quantity * unit_price);

-- The line that subtracts a deposit is the only negative line.
ALTER TABLE invoice_line ADD CONSTRAINT line_amounts CHECK (deposit_invoice_id IS NOT NULL OR (quantity > 0 AND unit_price >= 0 AND discount BETWEEN 0 AND quantity * unit_price));

ALTER TABLE invoice ADD CHECK (total >= 0);
