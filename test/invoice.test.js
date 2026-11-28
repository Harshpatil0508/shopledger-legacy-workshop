const assert = require('node:assert/strict');
const test = require('node:test');
const { computeInvoiceFigures, render } = require('../lib/invoice');

test('invoice figures match a full-price order billed at the default GST rate', () => {
  const order = {
    items: [{ name: 'Tea', sku: 'TEA', hsn: '0902', price: 50, qty: 2 }],
    subtotal: 100,
    discount: 0,
    tax: 18,
    total: 118
  };

  assert.deepEqual(computeInvoiceFigures(order), {
    subtotal: 100,
    discount: 0,
    tax: 18,
    cgst: 9,
    sgst: 9,
    total: 118,
    rows: [{
      name: 'Tea', sku: 'TEA', hsn: '0902', qty: 2, price: 50,
      gstPercent: 18, line: 100, lineTax: 18
    }]
  });
  assert.doesNotMatch(render(order), /Accountant Reconciliation Notice/);
});

test('invoice uses each HSN slab and displays the billed total', () => {
  const order = {
    id: 1001,
    items: [
      { name: 'Rice', hsn: '1006', price: 100, qty: 1 },
      { name: 'Ghee', hsn: '0405', price: 100, qty: 1 }
    ],
    subtotal: 200,
    discount: 0,
    tax: 17,
    total: 217
  };

  const { rows, ...totals } = computeInvoiceFigures(order);
  assert.deepEqual(rows.map(({ hsn, gstPercent, lineTax }) => ({
    hsn, gstPercent, lineTax
  })), [
    { hsn: '1006', gstPercent: 5, lineTax: 5 },
    { hsn: '0405', gstPercent: 12, lineTax: 12 }
  ]);
  assert.deepEqual(totals, {
    subtotal: 200, discount: 0, tax: 17, cgst: 8.5, sgst: 8.5, total: 217
  });

  const html = render(order);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td class="r">₹17\.00/);
  assert.match(html, /Invoice Total<\/td><td class="r">₹217\.00/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('invoice accepts explicit percentage, decimal and zero GST rates', () => {
  const { rows, tax, total } = computeInvoiceFigures({
    items: [
      { price: 100, qty: 1, gstRate: 5 },
      { price: 100, qty: 1, gstRate: 0.05 },
      { price: 100, qty: 1, gstRate: 0 }
    ],
    tax: 10,
    total: 310
  });

  assert.deepEqual(rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]), [
    [5, 5], [5, 5], [0, 0]
  ]);
  assert.equal(tax, 10);
  assert.equal(total, 310);
});

test('invoice honors the percentage coupon cap and applies GST after discount', () => {
  const order = {
    items: [{ name: 'Tea', hsn: '0902', price: 2000, qty: 1 }],
    coupon: 'SAVE10',
    subtotal: 2000,
    discount: 150,
    tax: 333,
    total: 2183
  };

  const { discount, tax, cgst, sgst, total } = computeInvoiceFigures(order);
  assert.deepEqual({ discount, tax, cgst, sgst, total }, {
    discount: 150, tax: 333, cgst: 166.5, sgst: 166.5, total: 2183
  });
  const html = render(order);
  assert.match(html, /Coupon Discount \(SAVE10\)<\/td><td[^>]*>-₹150\.00/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('invoice computes GST after the flat coupon discount', () => {
  const { discount, tax, total } = computeInvoiceFigures({
    items: [{ name: 'Tea', hsn: '0902', price: 300, qty: 1 }],
    coupon: 'FLAT50',
    subtotal: 300,
    discount: 50,
    tax: 45,
    total: 295
  });

  assert.deepEqual({ discount, tax, total }, { discount: 50, tax: 45, total: 295 });
});

test('invoice rounds GST per line before adding and splitting it', () => {
  const { rows, tax, cgst, sgst, total } = computeInvoiceFigures({
    items: [
      { price: 0.03, qty: 1 },
      { price: 0.03, qty: 1 }
    ],
    subtotal: 0.06,
    discount: 0,
    tax: 0.02,
    total: 0.08
  });

  assert.deepEqual(rows.map(row => row.lineTax), [0.01, 0.01]);
  assert.deepEqual({ tax, cgst, sgst, total }, {
    tax: 0.02, cgst: 0.01, sgst: 0.01, total: 0.08
  });
});

test('invoice displays the billed total and GST breakdown for a mixed-slab order with a coupon', () => {
  const order = {
    id: 1002,
    items: [
      { name: 'Rice', hsn: '1006', price: 200, qty: 2 },
      { name: 'Ghee', hsn: '0405', price: 200, qty: 1 }
    ],
    coupon: 'SAVE10',
    subtotal: 600,
    discount: 60,
    tax: 39.6,
    total: 579.6
  };

  const { rows, ...totals } = computeInvoiceFigures(order);
  assert.deepEqual(totals, {
    subtotal: 600, discount: 60, tax: 39.6, cgst: 19.8, sgst: 19.8, total: 579.6
  });
  assert.deepEqual(rows.map(row => [row.gstPercent, row.lineTax]), [[5, 18], [12, 21.6]]);

  const html = render(order);
  assert.match(html, /Total GST\)<\/td><td class="r">₹39\.60/);
  assert.match(html, /Invoice Total<\/td><td class="r">₹579\.60/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('invoice reconciliation notice reports both totals and a signed one-paisa difference', () => {
  const order = {
    id: 1003,
    items: [{ name: 'Tea', hsn: '0902', price: 100, qty: 1 }]
  };

  assert.match(render({ ...order, total: 117.99 }),
    /Accountant Reconciliation Notice:<\/strong> Invoice computed total \(₹118\.00\) differs from Order Ledger recorded total \(₹117\.99\) by \+₹0\.01/);
  assert.match(render({ ...order, total: 118.01 }),
    /Accountant Reconciliation Notice:<\/strong> Invoice computed total \(₹118\.00\) differs from Order Ledger recorded total \(₹118\.01\) by -₹0\.01/);
});
