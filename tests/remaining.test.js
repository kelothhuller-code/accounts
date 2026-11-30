const test = require('node:test');
const assert = require('node:assert/strict');
const { isolate, party } = require('./support');

test('Bug 1: remaining cleared when arrival transitions from storage to billed, edited, or settled', () => {
  const { db, state } = isolate();
  const sup = party(db, 'Test Planter');

  // Add an active purchase commitment
  const com = db.addCommitment({
    category: 'purchase',
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RCA',
    type: 'end_product',
    quantity: 5000,
    rate: 383,
    status: 'active'
  });
  assert.equal(com.fulfilledQty, 0);

  // Step 1: Add a storage arrival (50 bags, 2,500 kg, OT 26 -> 1,300 EP)
  const arr = db.addArrival({
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RCA',
    weight: 2500,
    bags: 50,
    outturn: 26,
    outturnType: 'per_50kg',
    endProductWeight: 1300,
    rateType: 'storage',
    rate: 0
  });

  const savedArr1 = state.arrivals.find(a => a.id === arr.id);
  assert.equal(savedArr1.status, 'storage');
  assert.equal(savedArr1.remainingEndProduct, 1300);
  assert.equal(savedArr1.remainingBags, 50);

  // Step 2: updateArrival transition from storage to commitment bill
  db.updateArrival(arr.id, {
    rateType: 'commitment',
    commitmentId: com.id,
    rate: 383
  });

  const savedArr2 = state.arrivals.find(a => a.id === arr.id);
  assert.equal(savedArr2.status, 'billed');
  assert.equal(savedArr2.remainingEndProduct, 0);
  assert.equal(savedArr2.remainingBags, 0);

  const updatedCom1 = state.commitments.find(c => c.id === com.id);
  assert.equal(updatedCom1.fulfilledQty, 1300);

  // Step 3: Edit the billed arrival's EP (e.g. 1,290). Remaining stays 0/0.
  db.updateArrival(arr.id, {
    weight: 2500,
    bags: 50,
    outturn: 25.8,
    endProductWeight: 1290
  });

  const savedArr3 = state.arrivals.find(a => a.id === arr.id);
  assert.equal(savedArr3.status, 'billed');
  assert.equal(savedArr3.remainingEndProduct, 0);
  assert.equal(savedArr3.remainingBags, 0);

  // Step 4: Add a storage lot, settle part of it (settleStorageArrivals, 500 EP), then edit its outturn.
  const arrPartial = db.addArrival({
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RCA',
    weight: 2500,
    bags: 50,
    outturn: 26,
    outturnType: 'per_50kg',
    endProductWeight: 1300,
    rateType: 'storage',
    rate: 0
  });

  // Create another commitment to settle against
  const comSettle = db.addCommitment({
    category: 'purchase',
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RCA',
    type: 'weight',
    quantity: 2000,
    rate: 390,
    status: 'active'
  });

  db.settleStorageArrivals({
    supplierId: sup.id,
    arrivalIds: [arrPartial.id],
    commitmentId: comSettle.id,
    settleMode: 'end_product',
    settleEndProduct: 500,
    settlementRate: 390,
    rateUnit: 'per_kg_ep'
  });

  const savedArrPartial1 = state.arrivals.find(a => a.id === arrPartial.id);
  assert.equal(savedArrPartial1.status, 'partial_settled');
  assert.equal(savedArrPartial1.settledEndProduct, 500);
  assert.equal(savedArrPartial1.remainingEndProduct, 800);

  // Edit outturn of partial settled lot: status stays partial_settled and remaining = new EP - 500
  db.updateArrival(arrPartial.id, {
    weight: 2500,
    bags: 50,
    outturn: 28,
    endProductWeight: 1400
  });

  const savedArrPartial2 = state.arrivals.find(a => a.id === arrPartial.id);
  assert.equal(savedArrPartial2.status, 'partial_settled');
  assert.equal(savedArrPartial2.remainingEndProduct, 900); // 1400 - 500

  // Guard test: Cannot bill directly a lot that has settlements
  assert.throws(() => {
    db.updateArrival(arrPartial.id, {
      rateType: 'fixed',
      rate: 400
    });
  }, /Lot has storage settlements/);
});

test('Bug 1: remaining cleared when dispatch transitions from storage_out to billed', () => {
  const { db, state } = isolate();
  const buyer = party(db, 'Test Buyer');

  const comSale = db.addCommitment({
    category: 'sale',
    supplierId: buyer.id,
    supplierName: buyer.name,
    product: 'RC EP',
    type: 'weight',
    quantity: 5000,
    rate: 410,
    status: 'active'
  });

  // Step 1: Add a storage_out dispatch (50 bags, 2,500 kg EP)
  const disp = db.addDispatch({
    supplierId: buyer.id,
    supplierName: buyer.name,
    product: 'RC EP',
    weight: 2500,
    bags: 50,
    outturn: 50,
    endProductWeight: 2500,
    rateType: 'storage_out',
    rate: 0
  });

  const savedDisp1 = state.dispatches.find(d => d.id === disp.id);
  assert.equal(savedDisp1.status, 'storage_out');
  assert.equal(savedDisp1.remainingEndProduct, 2500);
  assert.equal(savedDisp1.remainingBags, 50);

  // Step 2: updateDispatch to commitment bill
  db.updateDispatch(disp.id, {
    rateType: 'commitment',
    commitmentId: comSale.id,
    rate: 410
  });

  const savedDisp2 = state.dispatches.find(d => d.id === disp.id);
  assert.equal(savedDisp2.status, 'billed');
  assert.equal(savedDisp2.remainingEndProduct, 0);
  assert.equal(savedDisp2.remainingBags, 0);

  const updatedComSale = state.commitments.find(c => c.id === comSale.id);
  assert.equal(updatedComSale.fulfilledQty, 2500);

  // Step 3: Edit billed dispatch EP
  db.updateDispatch(disp.id, {
    weight: 2450,
    bags: 49,
    endProductWeight: 2450
  });

  const savedDisp3 = state.dispatches.find(d => d.id === disp.id);
  assert.equal(savedDisp3.status, 'billed');
  assert.equal(savedDisp3.remainingEndProduct, 0);
  assert.equal(savedDisp3.remainingBags, 0);
});
