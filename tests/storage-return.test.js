const test = require('node:test');
const assert = require('node:assert/strict');
const { isolate, party } = require('./support');

test('Section 4: Storage Return against store-in (dispatch side) - Excel 9,876 kg scenario and full return', () => {
  const { db, state } = isolate();
  const sup = party(db, 'Midlaj Planter');

  // Create store-in arrival (e.g. 10,000 kg EP, 200 bags)
  const arr = db.addArrival({
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RCA',
    weight: 20000,
    bags: 200,
    outturn: 25,
    outturnType: 'per_50kg',
    endProductWeight: 10000,
    rateType: 'storage',
    rate: 0
  });

  assert.equal(arr.status, 'storage');
  assert.equal(arr.remainingEndProduct, 10000);
  assert.equal(arr.remainingBags, 200);

  // Return dispatch against this store-in arrival (9,876 kg EP, 197.52 bags)
  const disp = db.addDispatch({
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RCA',
    weight: 9876,
    bags: 197.52,
    outturn: 50,
    endProductWeight: 9876,
    rateType: 'storage_return',
    rate: 0,
    returnAgainst: [{
      arrivalId: arr.id,
      arrivalNo: arr.arrivalNo,
      bags: 197.52,
      endProductWeight: 9876
    }]
  });

  assert.equal(disp.rateType, 'storage_return');
  assert.equal(disp.netAmount, 0);
  assert.equal(disp.billAmount, 0);
  assert.equal(disp.taxableAmount, 0);
  assert.equal(disp.status, 'returned_against_storein');

  const updatedArr = state.arrivals.find(a => a.id === arr.id);
  assert.equal(updatedArr.remainingEndProduct, 124); // 10000 - 9876
  assert.equal(updatedArr.returnedEndProduct, 9876);
  assert.equal(updatedArr.returnedBags, 197.52);
  assert.ok(updatedArr.returnDispatchIds.includes(disp.id));
  assert.equal(updatedArr.status, 'storage');

  // Daily dispatch value / turnover must NOT count this storage return dispatch
  const metrics = db.getDashboardMetrics();
  assert.equal(metrics.daily.dispatchValue, 0);
  assert.equal(metrics.global.totalSalesValue, 0);

  // Now return the remaining 124 kg EP
  const disp2 = db.addDispatch({
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RCA',
    weight: 124,
    bags: 2.48,
    outturn: 50,
    endProductWeight: 124,
    rateType: 'storage_return',
    rate: 0,
    returnAgainst: [{
      arrivalId: arr.id,
      arrivalNo: arr.arrivalNo,
      bags: 2.48,
      endProductWeight: 124
    }]
  });

  const fullyReturnedArr = state.arrivals.find(a => a.id === arr.id);
  assert.equal(fullyReturnedArr.remainingEndProduct, 0);
  assert.equal(fullyReturnedArr.remainingBags, 0);
  assert.equal(fullyReturnedArr.returnedEndProduct, 10000);
  assert.equal(fullyReturnedArr.status, 'returned');
  assert.equal(fullyReturnedArr.returnDispatchIds.length, 2);
});

test('Section 4: Over-cap error when return quantity exceeds available lot storage', () => {
  const { db } = isolate();
  const sup = party(db, 'Test Supplier');

  const arr = db.addArrival({
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RCA',
    weight: 2000,
    bags: 40,
    endProductWeight: 1000,
    rateType: 'storage',
    rate: 0
  });

  // Attempting to return 1,200 kg EP against 1,000 kg EP available
  assert.throws(() => {
    db.addDispatch({
      supplierId: sup.id,
      supplierName: sup.name,
      product: 'RCA',
      weight: 1200,
      bags: 24,
      endProductWeight: 1200,
      rateType: 'storage_return',
      returnAgainst: [{
        arrivalId: arr.id,
        arrivalNo: arr.arrivalNo,
        bags: 24,
        endProductWeight: 1200
      }]
    });
  }, /exceeds available lot remaining/);
});

test('Section 4: Edit and Delete storage return restores original lot quantities', () => {
  const { db, state } = isolate();
  const sup = party(db, 'Test Supplier 2');

  const arr = db.addArrival({
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RC EP',
    weight: 5000,
    bags: 100,
    endProductWeight: 5000,
    rateType: 'storage',
    rate: 0
  });

  const disp = db.addDispatch({
    supplierId: sup.id,
    supplierName: sup.name,
    product: 'RC EP',
    weight: 2000,
    bags: 40,
    endProductWeight: 2000,
    rateType: 'storage_return',
    rate: 0,
    returnAgainst: [{
      arrivalId: arr.id,
      arrivalNo: arr.arrivalNo,
      bags: 40,
      endProductWeight: 2000
    }]
  });

  let arrCheck = state.arrivals.find(a => a.id === arr.id);
  assert.equal(arrCheck.remainingEndProduct, 3000);
  assert.equal(arrCheck.returnedEndProduct, 2000);

  // Edit return dispatch from 2000 kg to 2500 kg
  db.updateDispatch(disp.id, {
    weight: 2500,
    bags: 50,
    endProductWeight: 2500,
    rateType: 'storage_return',
    returnAgainst: [{
      arrivalId: arr.id,
      arrivalNo: arr.arrivalNo,
      bags: 50,
      endProductWeight: 2500
    }]
  });

  arrCheck = state.arrivals.find(a => a.id === arr.id);
  assert.equal(arrCheck.remainingEndProduct, 2500);
  assert.equal(arrCheck.returnedEndProduct, 2500);
  assert.equal(arrCheck.returnedBags, 50);

  // Deleting arrival with active return dispatch is blocked
  assert.throws(() => {
    db.deleteArrival(arr.id);
  }, /Delete the linked return first/);

  // Delete return dispatch
  db.deleteDispatch(disp.id);

  arrCheck = state.arrivals.find(a => a.id === arr.id);
  assert.equal(arrCheck.remainingEndProduct, 5000);
  assert.equal(arrCheck.remainingBags, 100);
  assert.equal(arrCheck.returnedEndProduct, 0);
  assert.equal(arrCheck.returnedBags, 0);
  assert.equal(arrCheck.status, 'storage');
  assert.equal((arrCheck.returnDispatchIds || []).length, 0);
});

test('Section 4: Reverse case - Return against store-out (arrival side)', () => {
  const { db, state } = isolate();
  const customer = party(db, 'Customer Cafe');

  // Customer took coffee on store-out (3,000 kg EP, 60 bags)
  const disp = db.addDispatch({
    supplierId: customer.id,
    supplierName: customer.name,
    product: 'RC EP',
    weight: 3000,
    bags: 60,
    outturn: 50,
    endProductWeight: 3000,
    rateType: 'storage_out',
    rate: 0
  });

  assert.equal(disp.status, 'storage_out');
  assert.equal(disp.remainingEndProduct, 3000);
  assert.equal(disp.remainingBags, 60);

  // Customer returns 1,000 kg EP (recorded as arrival with rateType: storage_return)
  const arrReturn = db.addArrival({
    supplierId: customer.id,
    supplierName: customer.name,
    product: 'RC EP',
    weight: 1000,
    bags: 20,
    outturn: 50,
    endProductWeight: 1000,
    rateType: 'storage_return',
    rate: 0,
    returnAgainst: [{
      dispatchId: disp.id,
      dispatchNo: disp.dispatchNo,
      bags: 20,
      endProductWeight: 1000
    }]
  });

  assert.equal(arrReturn.rateType, 'storage_return');
  assert.equal(arrReturn.netAmount, 0);
  assert.equal(arrReturn.status, 'returned_against_storeout');

  const updatedDisp = state.dispatches.find(d => d.id === disp.id);
  assert.equal(updatedDisp.remainingEndProduct, 2000);
  assert.equal(updatedDisp.remainingBags, 40);
  assert.equal(updatedDisp.returnedEndProduct, 1000);
  assert.ok(updatedDisp.returnArrivalIds.includes(arrReturn.id));

  // Ledger must NOT have financial balance for this return arrival
  const details = db.getSupplierDetails(customer.id);
  assert.equal(details.summary.netPayable, 0); // Excluded from financial balance

  // Delete the return arrival
  db.deleteArrival(arrReturn.id);

  const restoredDisp = state.dispatches.find(d => d.id === disp.id);
  assert.equal(restoredDisp.remainingEndProduct, 3000);
  assert.equal(restoredDisp.remainingBags, 60);
  assert.equal(restoredDisp.returnedEndProduct, 0);
  assert.equal(restoredDisp.returnArrivalIds.length, 0);
});
