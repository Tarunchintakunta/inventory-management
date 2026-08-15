import type { DB } from './db.js';
import { dayStr, nowIso, tx } from './db.js';
import { hashPassword } from './auth.js';

/**
 * Seeds a living hotel: The Meridian House (full operational state) and
 * Casa Azul Beach Resort (light data to prove multi-property).
 * All dates are relative to "today" so dashboards are alive on any day.
 */
export function seed(db: DB) {
  const iso = (daysAgo: number, h = 12, m = 0) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const day = (offset: number) => dayStr(offset);

  tx(db, () => {
    // ---------- properties ----------
    const insProp = db.prepare('INSERT INTO properties (name, code, timezone, address, created_at) VALUES (?, ?, ?, ?, ?)');
    const MER = Number(insProp.run('The Meridian House', 'MER', 'America/New_York', '14 Harbor Lane, Sag Harbor, NY', iso(400)).lastInsertRowid);
    const AZU = Number(insProp.run('Casa Azul Beach Resort', 'AZU', 'America/Cancun', 'Km 12 Carretera Tulum, MX', iso(300)).lastInsertRowid);

    // ---------- users ----------
    const pw = hashPassword('demo1234');
    const insUser = db.prepare('INSERT INTO users (name, email, username, password_hash, active, created_at) VALUES (?, ?, ?, ?, 1, ?)');
    const insRole = db.prepare('INSERT INTO user_roles (user_id, property_id, role) VALUES (?, ?, ?)');
    const mkUser = (name: string, username: string, roles: [number, string][]) => {
      const id = Number(insUser.run(name, `${username}@meridianhouse.example`, username, pw, iso(200)).lastInsertRowid);
      for (const [pid, role] of roles) insRole.run(id, pid, role);
      return id;
    };
    const amelia = mkUser('Amelia Voss', 'amelia', [[MER, 'owner'], [AZU, 'owner']]);
    const marcus = mkUser('Marcus Hale', 'marcus', [[MER, 'gm']]);
    const priya = mkUser('Priya Nair', 'priya', [[MER, 'front_desk']]);
    const rosa = mkUser('Rosa Delgado', 'rosa', [[MER, 'hk_supervisor']]);
    const lena = mkUser('Lena Kowalski', 'lena', [[MER, 'attendant']]);
    const diego = mkUser('Diego Fuentes', 'diego', [[MER, 'attendant']]);
    const sam = mkUser('Sam Whitaker', 'sam', [[MER, 'maintenance']]);
    const noah = mkUser('Noah Berg', 'noah', [[MER, 'inventory']]);
    const grace = mkUser('Grace Lin', 'grace', [[MER, 'finance']]);
    const isabel = mkUser('Isabel Marino', 'isabel', [[AZU, 'gm']]);
    mkUser('Mateo Cruz', 'mateo', [[AZU, 'front_desk']]);

    // ---------- room types & rooms (MER) ----------
    const insType = db.prepare('INSERT INTO room_types (property_id, name, code, base_rate, capacity) VALUES (?, ?, ?, ?, ?)');
    const KD = Number(insType.run(MER, 'King Deluxe', 'KD', 320, 2).lastInsertRowid);
    const TC = Number(insType.run(MER, 'Twin Classic', 'TC', 280, 2).lastInsertRowid);
    const JS = Number(insType.run(MER, 'Junior Suite', 'JS', 450, 3).lastInsertRowid);
    const TS = Number(insType.run(MER, 'Terrace Suite', 'TS', 620, 4).lastInsertRowid);

    const insRoom = db.prepare(
      'INSERT INTO rooms (property_id, room_type_id, number, floor, hk_status, occupancy, ooo, ooo_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const roomIds = new Map<string, number>();
    const mkRoom = (num: string, floor: number, type: number, hk: string, occ: string, ooo = 0, oooReason: string | null = null) => {
      const id = Number(insRoom.run(MER, type, num, floor, hk, occ, ooo, oooReason).lastInsertRowid);
      roomIds.set(num, id);
      return id;
    };
    // Floor 1
    mkRoom('101', 1, KD, 'clean', 'occupied');
    mkRoom('102', 1, KD, 'clean', 'vacant');
    mkRoom('103', 1, TC, 'dirty', 'vacant');            // yesterday's checkout, pending clean; today's arrival assigned here
    mkRoom('104', 1, TC, 'inspected', 'vacant');
    mkRoom('105', 1, JS, 'inspected', 'vacant');
    mkRoom('106', 1, KD, 'dirty', 'vacant');            // clean in progress (Lena)
    // Floor 2
    mkRoom('201', 2, KD, 'inspected', 'vacant');
    mkRoom('202', 2, KD, 'clean', 'occupied');
    mkRoom('203', 2, TC, 'clean', 'vacant');
    mkRoom('204', 2, KD, 'dirty', 'vacant', 1, 'AC compressor failure');
    mkRoom('205', 2, JS, 'inspected', 'vacant');
    mkRoom('206', 2, TC, 'clean', 'vacant');
    // Floor 3
    mkRoom('301', 3, KD, 'clean', 'vacant');
    mkRoom('302', 3, KD, 'clean', 'occupied');          // leaking faucet ticket, in progress
    mkRoom('303', 3, TC, 'dirty', 'occupied');          // stayover clean pending
    mkRoom('304', 3, TC, 'inspected', 'vacant');
    mkRoom('305', 3, JS, 'dirty', 'vacant');            // yesterday's checkout, pending clean
    mkRoom('306', 3, JS, 'clean', 'vacant');
    // Floor 4
    mkRoom('401', 4, KD, 'clean', 'occupied');
    mkRoom('402', 4, KD, 'clean', 'vacant');            // cleaned by Diego, awaiting inspection
    mkRoom('403', 4, TC, 'clean', 'vacant');
    mkRoom('404', 4, KD, 'inspected', 'vacant');
    mkRoom('405', 4, TS, 'clean', 'occupied');          // VIP departing today
    mkRoom('406', 4, TS, 'inspected', 'vacant');        // VIP arrival today, ready

    // ---------- guests ----------
    const insGuest = db.prepare('INSERT INTO guests (first_name, last_name, email, phone, vip, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const mkGuest = (first: string, last: string, vip = 0, notes = '') =>
      Number(insGuest.run(first, last, `${first.toLowerCase()}.${last.toLowerCase()}@guests.example`, '+1 555 0100', vip, notes, iso(60)).lastInsertRowid);
    const gEthan = mkGuest('Ethan', 'Brooks');
    const gMaya = mkGuest('Maya', 'Patel');
    const gVictor = mkGuest('Victor', 'Alonso', 1, 'Prefers still water, late checkout when possible');
    const gHannah = mkGuest('Hannah', 'Kim');
    const gLiam = mkGuest('Liam', "O'Connor");
    const gAva = mkGuest('Ava', 'Thompson');
    const gNora = mkGuest('Nora', 'Chen', 1, 'Anniversary stay — sparkling wine in room');
    const gJames = mkGuest('James', 'Okafor');
    const gSofia = mkGuest('Sofia', 'Reyes');
    const gOwen = mkGuest('Owen', 'Hart');
    const gIsla = mkGuest('Isla', 'Fraser');
    const gTheo = mkGuest('Theo', 'Mancini');
    const gZara = mkGuest('Zara', 'Ahmed');
    const gFelix = mkGuest('Felix', 'Nguyen');

    // ---------- reservations (MER) ----------
    const insRes = db.prepare(
      `INSERT INTO reservations (property_id, confirmation, guest_id, room_type_id, room_id, status, check_in_date, check_out_date,
        adults, children, rate, source, notes, checked_in_at, checked_out_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let confSeq = 4200;
    const mkRes = (o: {
      guest: number; type: number; room?: string | null; status: string; inDay: number; outDay: number;
      rate: number; adults?: number; children?: number; source?: string; notes?: string;
    }) => {
      const conf = `HM-${confSeq++}`;
      const roomId = o.room ? roomIds.get(o.room)! : null;
      const checkedInAt = ['checked_in', 'checked_out'].includes(o.status) ? iso(-o.inDay, 15, 20) : null;
      const checkedOutAt = o.status === 'checked_out' ? iso(-o.outDay, 10, 45) : null;
      return Number(insRes.run(
        MER, conf, o.guest, o.type, roomId, o.status, day(o.inDay), day(o.outDay),
        o.adults ?? 2, o.children ?? 0, o.rate, o.source ?? 'direct', o.notes ?? '',
        checkedInAt, checkedOutAt, iso(Math.max(-o.inDay + 3, 1), 9, 0),
      ).lastInsertRowid);
    };

    // In house
    mkRes({ guest: gEthan, type: KD, room: '101', status: 'checked_in', inDay: -2, outDay: 0, rate: 320 });
    mkRes({ guest: gMaya, type: KD, room: '202', status: 'checked_in', inDay: -1, outDay: 0, rate: 320, source: 'ota' });
    mkRes({ guest: gVictor, type: TS, room: '405', status: 'checked_in', inDay: -3, outDay: 0, rate: 620, notes: 'VIP — GM to see off' });
    mkRes({ guest: gHannah, type: KD, room: '302', status: 'checked_in', inDay: -1, outDay: 2, rate: 335 });
    mkRes({ guest: gLiam, type: TC, room: '303', status: 'checked_in', inDay: -2, outDay: 1, rate: 280, source: 'ota' });
    mkRes({ guest: gAva, type: KD, room: '401', status: 'checked_in', inDay: -1, outDay: 3, rate: 320 });
    // Arrivals today
    mkRes({ guest: gNora, type: TS, room: '406', status: 'booked', inDay: 0, outDay: 3, rate: 620, notes: 'Anniversary — amenity set up' });
    mkRes({ guest: gJames, type: TC, room: '103', status: 'booked', inDay: 0, outDay: 2, rate: 280, source: 'ota' });
    mkRes({ guest: gSofia, type: JS, room: null, status: 'booked', inDay: 0, outDay: 4, rate: 450 });
    // Future
    mkRes({ guest: gOwen, type: KD, room: null, status: 'booked', inDay: 1, outDay: 4, rate: 320 });
    mkRes({ guest: gIsla, type: JS, room: '205', status: 'booked', inDay: 2, outDay: 5, rate: 450, source: 'ota' });
    mkRes({ guest: gTheo, type: TC, room: null, status: 'booked', inDay: 3, outDay: 6, rate: 280 });
    mkRes({ guest: gZara, type: TS, room: null, status: 'booked', inDay: 5, outDay: 9, rate: 620 });
    // History
    mkRes({ guest: gFelix, type: JS, room: '105', status: 'checked_out', inDay: -5, outDay: -1, rate: 450 });
    mkRes({ guest: gOwen, type: KD, room: '201', status: 'checked_out', inDay: -4, outDay: -2, rate: 320 });
    mkRes({ guest: gIsla, type: TC, room: '304', status: 'checked_out', inDay: -6, outDay: -3, rate: 280, source: 'ota' });
    mkRes({ guest: gTheo, type: TC, room: null, status: 'cancelled', inDay: 1, outDay: 3, rate: 280 });

    // ---------- housekeeping tasks (MER) ----------
    const insTask = db.prepare(
      `INSERT INTO housekeeping_tasks (property_id, room_id, type, status, priority, assigned_to, due_date, notes,
        started_at, completed_at, inspected_by, inspected_at, inspection_status, inspection_notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    // Live board
    insTask.run(MER, roomIds.get('103')!, 'checkout_clean', 'pending', 'high', lena, day(0), 'Arrival due today — turn first', null, null, null, null, null, null, priya, iso(0, 7, 40));
    insTask.run(MER, roomIds.get('305')!, 'checkout_clean', 'pending', 'normal', null, day(0), '', null, null, null, null, null, null, rosa, iso(0, 7, 45));
    insTask.run(MER, roomIds.get('106')!, 'checkout_clean', 'in_progress', 'normal', lena, day(0), '', iso(0, 9, 5), null, null, null, null, null, rosa, iso(0, 7, 45));
    insTask.run(MER, roomIds.get('402')!, 'checkout_clean', 'done', 'normal', diego, day(0), '', iso(0, 8, 30), iso(0, 9, 10), null, null, null, null, rosa, iso(0, 7, 45));
    insTask.run(MER, roomIds.get('303')!, 'stayover', 'pending', 'normal', diego, day(0), 'Guest out until 2pm', null, null, null, null, null, null, rosa, iso(0, 8, 0));
    insTask.run(MER, roomIds.get('204')!, 'deep_clean', 'pending', 'low', null, day(1), 'After AC repair completes', null, null, null, null, null, null, rosa, iso(1, 16, 0));
    // History for reports (past 6 days)
    const histRooms = ['105', '201', '304', '102', '203', '306', '403', '301'];
    for (let i = 0; i < 8; i++) {
      const daysAgo = (i % 6) + 1;
      const attendant = i % 2 === 0 ? lena : diego;
      const start = iso(daysAgo, 9 + (i % 3), 10);
      const end = iso(daysAgo, 9 + (i % 3), 10 + 28 + (i * 3) % 17);
      const failed = i === 5;
      insTask.run(
        MER, roomIds.get(histRooms[i])!, 'checkout_clean', failed ? 'failed' : 'inspected', 'normal', attendant, day(-daysAgo), '',
        start, end, rosa, iso(daysAgo, 13, 30), failed ? 'failed' : 'passed', failed ? 'Bathroom glass smudged; redo' : '', rosa, iso(daysAgo, 8, 0),
      );
    }

    // ---------- maintenance (MER) ----------
    const insTicket = db.prepare(
      `INSERT INTO maintenance_tickets (property_id, room_id, location, title, description, category, priority, status,
        set_room_ooo, reported_by, assigned_to, resolved_at, resolution_notes, closed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insTicket.run(MER, roomIds.get('204')!, 'Room 204', 'AC compressor failure', 'Unit blowing warm air; compressor not engaging. Parts ordered.', 'hvac', 'urgent', 'in_progress', 1, priya, sam, null, null, null, iso(1, 14, 20));
    insTicket.run(MER, roomIds.get('302')!, 'Room 302', 'Bathroom faucet dripping', 'Guest reported steady drip. Cartridge likely worn.', 'plumbing', 'high', 'open', 0, rosa, sam, null, null, null, iso(0, 8, 15));
    insTicket.run(MER, null, 'Lobby', 'Chandelier bulb flickering', 'Northeast fixture, second bulb from wall.', 'electrical', 'medium', 'open', 0, priya, null, null, null, null, iso(0, 7, 55));
    insTicket.run(MER, null, 'Pool deck', 'Gate latch sticking', 'Latch needs lubrication or replacement.', 'general', 'low', 'on_hold', 0, marcus, sam, null, null, null, iso(3, 11, 0));
    insTicket.run(MER, roomIds.get('105')!, 'Room 105', 'TV remote unresponsive', 'Replaced batteries and re-paired remote.', 'appliance', 'low', 'closed', 0, priya, sam, iso(2, 15, 0), 'Re-paired remote; tested OK.', iso(2, 16, 0), iso(3, 9, 30));
    insTicket.run(MER, null, 'Gym', 'Treadmill belt slipping', 'Tensioned belt to spec.', 'appliance', 'medium', 'resolved', 0, marcus, sam, iso(1, 17, 10), 'Adjusted tension; monitored 20 min.', null, iso(2, 10, 0));

    // ---------- inventory (MER) ----------
    const insLoc = db.prepare('INSERT INTO storage_locations (property_id, name, kind) VALUES (?, ?, ?)');
    const locMain = Number(insLoc.run(MER, 'Main Store', 'store').lastInsertRowid);
    const locPantry = Number(insLoc.run(MER, 'Housekeeping Pantry', 'pantry').lastInsertRowid);
    const locKitchen = Number(insLoc.run(MER, 'Kitchen Store', 'kitchen').lastInsertRowid);
    const locBar = Number(insLoc.run(MER, 'Bar', 'bar').lastInsertRowid);
    const locShop = Number(insLoc.run(MER, 'Maintenance Shop', 'maintenance').lastInsertRowid);

    const insCat = db.prepare('INSERT INTO item_categories (name) VALUES (?)');
    const catLinen = Number(insCat.run('Linen').lastInsertRowid);
    const catAmenity = Number(insCat.run('Guest Amenities').lastInsertRowid);
    const catClean = Number(insCat.run('Cleaning Supplies').lastInsertRowid);
    const catBev = Number(insCat.run('Minibar & Beverage').lastInsertRowid);
    const catFood = Number(insCat.run('Food & Dry Goods').lastInsertRowid);
    const catMaint = Number(insCat.run('Maintenance Parts').lastInsertRowid);
    const catOffice = Number(insCat.run('Office & Front Desk').lastInsertRowid);

    const insVendor = db.prepare('INSERT INTO vendors (property_id, name, contact_name, email, phone, terms, active) VALUES (?, ?, ?, ?, ?, ?, 1)');
    const vCrest = Number(insVendor.run(MER, 'Crestline Linen Co.', 'Dana Whit', 'orders@crestlinelinen.example', '+1 555 0182', 'Net 30').lastInsertRowid);
    const vPure = Number(insVendor.run(MER, 'PureSource Amenities', 'Kai Osman', 'sales@puresource.example', '+1 555 0117', 'Net 15').lastInsertRowid);
    const vMetro = Number(insVendor.run(MER, 'Metro Food Distributors', 'Lou Ferraro', 'lou@metrofood.example', '+1 555 0195', 'Net 7').lastInsertRowid);
    const vBright = Number(insVendor.run(MER, 'BrightChem Supplies', 'Ana Duarte', 'ana@brightchem.example', '+1 555 0164', 'Net 30').lastInsertRowid);
    const vHartley = Number(insVendor.run(MER, 'Hartley Maintenance Parts', 'Gus Hartley', 'gus@hartleyparts.example', '+1 555 0149', 'Due on receipt').lastInsertRowid);

    const insItem = db.prepare(
      `INSERT INTO items (property_id, category_id, name, sku, unit, cost_per_unit, par_level, reorder_point, reorder_qty, vendor_id, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    );
    const itemIds = new Map<string, number>();
    const mkItem = (cat: number, name: string, sku: string, unit: string, cost: number, par: number, rp: number, rq: number, vendor: number) => {
      const id = Number(insItem.run(MER, cat, name, sku, unit, cost, par, rp, rq, vendor).lastInsertRowid);
      itemIds.set(sku, id);
      return id;
    };
    mkItem(catLinen, 'King Sheet Set', 'LIN-001', 'set', 38, 90, 40, 40, vCrest);
    mkItem(catLinen, 'Twin Sheet Set', 'LIN-002', 'set', 31, 70, 30, 30, vCrest);
    mkItem(catLinen, 'Bath Towel', 'LIN-003', 'each', 9.5, 220, 120, 120, vCrest);
    mkItem(catLinen, 'Hand Towel', 'LIN-004', 'each', 4.2, 180, 90, 100, vCrest);
    mkItem(catLinen, 'Bathrobe', 'LIN-005', 'each', 24, 40, 15, 20, vCrest);
    mkItem(catAmenity, 'Shampoo 40ml', 'AME-001', 'each', 0.85, 500, 200, 400, vPure);
    mkItem(catAmenity, 'Conditioner 40ml', 'AME-002', 'each', 0.85, 500, 200, 400, vPure);
    mkItem(catAmenity, 'Body Wash 40ml', 'AME-003', 'each', 0.9, 500, 200, 400, vPure);
    mkItem(catAmenity, 'Soap Bar', 'AME-004', 'each', 0.45, 600, 250, 500, vPure);
    mkItem(catAmenity, 'Slippers (pair)', 'AME-005', 'pair', 2.1, 200, 80, 150, vPure);
    mkItem(catAmenity, 'Toilet Paper Roll', 'AME-007', 'roll', 0.55, 600, 250, 500, vPure);
    mkItem(catClean, 'All-Purpose Cleaner 5L', 'CLN-001', 'jug', 14, 24, 10, 12, vBright);
    mkItem(catClean, 'Glass Cleaner 1L', 'CLN-002', 'bottle', 6.5, 30, 12, 18, vBright);
    mkItem(catClean, 'Disinfectant 5L', 'CLN-003', 'jug', 17, 20, 8, 10, vBright);
    mkItem(catClean, 'Microfiber Cloths (pk 12)', 'CLN-004', 'pack', 8, 25, 10, 15, vBright);
    mkItem(catBev, 'Still Water 500ml', 'BEV-001', 'bottle', 0.4, 400, 150, 300, vMetro);
    mkItem(catBev, 'Sparkling Water 330ml', 'BEV-002', 'bottle', 0.65, 250, 100, 200, vMetro);
    mkItem(catBev, 'Espresso Capsules', 'BEV-003', 'each', 0.48, 800, 300, 600, vMetro);
    mkItem(catBev, 'Red Wine Split 187ml', 'BEV-004', 'bottle', 4.8, 60, 24, 36, vMetro);
    mkItem(catBev, 'Craft Chocolate Bar', 'BEV-005', 'each', 2.4, 120, 50, 100, vMetro);
    mkItem(catFood, 'Breakfast Granola', 'FNB-001', 'kg', 6.5, 30, 12, 20, vMetro);
    mkItem(catFood, 'Whole Milk 1L', 'FNB-002', 'carton', 1.3, 40, 18, 30, vMetro);
    mkItem(catFood, 'Orange Juice 1L', 'FNB-003', 'carton', 2.1, 36, 15, 24, vMetro);
    mkItem(catMaint, 'AC Filter 24x24', 'MNT-001', 'each', 18, 12, 6, 8, vHartley);
    mkItem(catMaint, 'LED Bulb E26', 'MNT-002', 'each', 3.2, 48, 20, 30, vHartley);
    mkItem(catMaint, 'Shower Cartridge', 'MNT-003', 'each', 22, 10, 4, 6, vHartley);
    mkItem(catOffice, 'Key Cards (pk 100)', 'OFC-001', 'pack', 28, 6, 2, 4, vPure);
    mkItem(catOffice, 'Printer Paper (ream)', 'OFC-002', 'ream', 5.5, 20, 8, 12, vPure);

    // ---------- purchase orders (MER) ----------
    const insPO = db.prepare(
      `INSERT INTO purchase_orders (property_id, vendor_id, po_number, status, notes, expected_date, created_by,
        submitted_at, approved_by, approved_at, received_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insPOLine = db.prepare('INSERT INTO po_lines (po_id, item_id, qty, unit_cost, received_qty) VALUES (?, ?, ?, ?, ?)');

    // PO-0001 — fully received linen restock (history)
    const po1 = Number(insPO.run(MER, vCrest, 'PO-0001', 'received', 'Quarterly linen restock', day(-6), noah, iso(9, 10, 0), marcus, iso(8, 9, 30), iso(6, 11, 15), iso(9, 9, 45)).lastInsertRowid);
    insPOLine.run(po1, itemIds.get('LIN-003')!, 120, 9.5, 120);
    insPOLine.run(po1, itemIds.get('LIN-001')!, 40, 38, 40);
    // PO-0002 — approved, awaiting delivery (the E2E receiving flow)
    const po2 = Number(insPO.run(MER, vPure, 'PO-0002', 'approved', 'Amenity replenishment', day(1), noah, iso(2, 9, 0), marcus, iso(1, 16, 40), null, iso(2, 8, 50)).lastInsertRowid);
    insPOLine.run(po2, itemIds.get('AME-001')!, 400, 0.85, 0);
    insPOLine.run(po2, itemIds.get('AME-007')!, 500, 0.55, 0);
    // PO-0003 — submitted, above the inventory approval limit (approval threshold demo)
    const po3 = Number(insPO.run(MER, vMetro, 'PO-0003', 'submitted', 'Beverage & breakfast order', day(2), noah, iso(0, 8, 20), null, null, null, iso(0, 8, 10)).lastInsertRowid);
    insPOLine.run(po3, itemIds.get('BEV-003')!, 600, 0.48, 0);
    insPOLine.run(po3, itemIds.get('BEV-001')!, 300, 0.4, 0);
    insPOLine.run(po3, itemIds.get('FNB-001')!, 20, 6.5, 0);
    insPOLine.run(po3, itemIds.get('FNB-003')!, 40, 2.1, 0);
    // PO-0004 — draft
    const po4 = Number(insPO.run(MER, vHartley, 'PO-0004', 'draft', 'HVAC parts for room 204 repair', day(3), noah, null, null, null, null, iso(0, 10, 5)).lastInsertRowid);
    insPOLine.run(po4, itemIds.get('MNT-001')!, 8, 18, 0);
    insPOLine.run(po4, itemIds.get('MNT-002')!, 24, 3.2, 0);

    // ---------- requisitions (MER) ----------
    const insReq = db.prepare(
      `INSERT INTO requisitions (property_id, department, status, needed_by, notes, requested_by, decided_by, decided_at, po_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insReqLine = db.prepare('INSERT INTO requisition_lines (requisition_id, item_id, qty, notes) VALUES (?, ?, ?, ?)');
    const req1 = Number(insReq.run(MER, 'Housekeeping', 'pending', day(1), 'Floor pantry running low before weekend', rosa, null, null, null, iso(0, 8, 5)).lastInsertRowid);
    insReqLine.run(req1, itemIds.get('LIN-003')!, 24, '');
    insReqLine.run(req1, itemIds.get('CLN-001')!, 4, '');
    const req2 = Number(insReq.run(MER, 'Maintenance', 'fulfilled', day(-3), 'Bulb stock for corridor sweep', sam, noah, iso(4, 10, 0), null, iso(4, 9, 30)).lastInsertRowid);
    insReqLine.run(req2, itemIds.get('MNT-002')!, 12, '');

    // ---------- stock movements → levels (MER) ----------
    // Every movement is recorded; stock_levels are derived from the sum so they always reconcile.
    const insMove = db.prepare(
      `INSERT INTO stock_movements (property_id, item_id, location_id, delta, type, unit_cost, reason, ref_type, ref_id, transfer_group, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const stock = new Map<string, number>();
    const move = (sku: string, loc: number, delta: number, type: string, opts: {
      cost?: number; reason?: string; refType?: string; refId?: number; group?: string; by?: number; at?: string;
    } = {}) => {
      const itemId = itemIds.get(sku)!;
      insMove.run(MER, itemId, loc, delta, type, opts.cost ?? 0, opts.reason ?? '', opts.refType ?? 'manual', opts.refId ?? null, opts.group ?? null, opts.by ?? noah, opts.at ?? nowIso());
      stock.set(`${itemId}:${loc}`, (stock.get(`${itemId}:${loc}`) ?? 0) + delta);
    };
    const opening: [string, number][] = [
      ['LIN-001', 38], ['LIN-002', 62], ['LIN-003', 60], ['LIN-004', 150], ['LIN-005', 28],
      ['AME-001', 210], ['AME-002', 340], ['AME-003', 360], ['AME-004', 480], ['AME-005', 140], ['AME-007', 260],
      ['CLN-001', 16], ['CLN-002', 22], ['CLN-003', 14], ['CLN-004', 18],
      ['BEV-001', 230], ['BEV-002', 180], ['BEV-003', 420], ['BEV-004', 44], ['BEV-005', 90],
      ['FNB-001', 22], ['FNB-002', 30], ['FNB-003', 26],
      ['MNT-001', 5], ['MNT-002', 40], ['MNT-003', 7],
      ['OFC-001', 4], ['OFC-002', 15],
    ];
    for (const [sku, qty] of opening) {
      move(sku, locMain, qty, 'adjust', { reason: 'Opening stock count', at: iso(25, 8, 0) });
    }
    // Receive PO-0001 (T-6)
    move('LIN-003', locMain, 120, 'receive', { cost: 9.5, reason: 'Received against PO-0001', refType: 'po', refId: po1, at: iso(6, 11, 15) });
    move('LIN-001', locMain, 40, 'receive', { cost: 38, reason: 'Received against PO-0001', refType: 'po', refId: po1, at: iso(6, 11, 20) });
    // Transfers to pantry / kitchen / shop
    move('LIN-003', locMain, -60, 'transfer', { group: 'tg1', reason: 'Weekly pantry top-up', by: rosa, at: iso(5, 9, 0) });
    move('LIN-003', locPantry, 60, 'transfer', { group: 'tg1', reason: 'Weekly pantry top-up', by: rosa, at: iso(5, 9, 0) });
    move('AME-001', locMain, -80, 'transfer', { group: 'tg2', reason: 'Pantry top-up', by: rosa, at: iso(5, 9, 5) });
    move('AME-001', locPantry, 80, 'transfer', { group: 'tg2', reason: 'Pantry top-up', by: rosa, at: iso(5, 9, 5) });
    move('AME-007', locMain, -100, 'transfer', { group: 'tg3', reason: 'Pantry top-up', by: rosa, at: iso(5, 9, 8) });
    move('AME-007', locPantry, 100, 'transfer', { group: 'tg3', reason: 'Pantry top-up', by: rosa, at: iso(5, 9, 8) });
    move('FNB-002', locMain, -18, 'transfer', { group: 'tg4', reason: 'Kitchen stock', at: iso(4, 7, 30) });
    move('FNB-002', locKitchen, 18, 'transfer', { group: 'tg4', reason: 'Kitchen stock', at: iso(4, 7, 30) });
    move('BEV-004', locMain, -20, 'transfer', { group: 'tg5', reason: 'Bar stock', at: iso(4, 7, 35) });
    move('BEV-004', locBar, 20, 'transfer', { group: 'tg5', reason: 'Bar stock', at: iso(4, 7, 35) });
    move('MNT-002', locMain, -12, 'transfer', { group: 'tg6', reason: 'Requisition #2 (Maintenance)', refType: 'requisition', refId: req2, at: iso(4, 10, 5) });
    move('MNT-002', locShop, 12, 'transfer', { group: 'tg6', reason: 'Requisition #2 (Maintenance)', refType: 'requisition', refId: req2, at: iso(4, 10, 5) });
    // Daily consumption (housekeeping + kitchen), last 6 days
    for (let d = 6; d >= 1; d--) {
      move('AME-001', locPantry, -(8 + (d % 3) * 2), 'consume', { cost: 0.85, reason: 'Room servicing', by: rosa, at: iso(d, 14, 0) });
      move('AME-007', locPantry, -(10 + (d % 4) * 2), 'consume', { cost: 0.55, reason: 'Room servicing', by: rosa, at: iso(d, 14, 5) });
      move('LIN-003', locPantry, -(6 + (d % 2) * 2), 'consume', { cost: 9.5, reason: 'Linen change (worn out)', by: rosa, at: iso(d, 14, 10) });
      move('BEV-003', locMain, -(30 + (d % 3) * 8), 'consume', { cost: 0.48, reason: 'Minibar restock', by: noah, at: iso(d, 16, 0) });
      move('FNB-002', locKitchen, -2, 'consume', { cost: 1.3, reason: 'Breakfast service', by: noah, at: iso(d, 11, 0) });
    }
    // Waste
    move('FNB-002', locKitchen, -3, 'waste', { cost: 1.3, reason: 'Expired — past use-by', at: iso(1, 18, 0) });
    move('BEV-004', locBar, -2, 'waste', { cost: 4.8, reason: 'Bottles broken during service', at: iso(3, 21, 30) });
    // Cycle count discrepancy
    move('AME-004', locMain, -6, 'count', { reason: 'Cycle count — variance', at: iso(2, 17, 0) });

    const insStock = db.prepare('INSERT INTO stock_levels (item_id, location_id, qty) VALUES (?, ?, ?)');
    for (const [key, qty] of stock) {
      const [itemId, locId] = key.split(':').map(Number);
      if (qty < 0) throw new Error(`Seed stock went negative for item ${itemId} at location ${locId}`);
      insStock.run(itemId, locId, qty);
    }

    // ---------- audit history (MER) ----------
    const insAudit = db.prepare(
      'INSERT INTO audit_log (property_id, user_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const audit = (user: number, action: string, entityType: string, entityId: number | null, details: Record<string, unknown>, at: string) =>
      insAudit.run(MER, user, action, entityType, entityId, JSON.stringify(details), at);
    audit(priya, 'reservation.check_in', 'reservation', 3, { room: '405', guest: 'Victor Alonso' }, iso(3, 15, 20));
    audit(priya, 'reservation.check_in', 'reservation', 1, { room: '101', guest: 'Ethan Brooks' }, iso(2, 15, 5));
    audit(priya, 'reservation.check_in', 'reservation', 5, { room: '303', guest: "Liam O'Connor" }, iso(2, 16, 40));
    audit(marcus, 'po.approve', 'po', po1, { po: 'PO-0001', total: 2660 }, iso(8, 9, 30));
    audit(noah, 'inventory.receive', 'item', itemIds.get('LIN-003')!, { item: 'Bath Towel', delta: 120 }, iso(6, 11, 15));
    audit(priya, 'reservation.check_in', 'reservation', 4, { room: '302', guest: 'Hannah Kim' }, iso(1, 15, 30));
    audit(priya, 'reservation.check_in', 'reservation', 2, { room: '202', guest: 'Maya Patel' }, iso(1, 17, 10));
    audit(priya, 'reservation.check_in', 'reservation', 6, { room: '401', guest: 'Ava Thompson' }, iso(1, 18, 25));
    audit(marcus, 'po.approve', 'po', po2, { po: 'PO-0002', total: 615 }, iso(1, 16, 40));
    audit(sam, 'maintenance.create', 'ticket', 1, { title: 'AC compressor failure', room: '204', ooo: true }, iso(1, 14, 20));
    audit(rosa, 'hk.inspection_pass', 'hk_task', 8, { room: '203' }, iso(1, 13, 30));
    audit(rosa, 'maintenance.create', 'ticket', 2, { title: 'Bathroom faucet dripping', room: '302' }, iso(0, 8, 15));
    audit(noah, 'po.submit', 'po', po3, { po: 'PO-0003' }, iso(0, 8, 20));
    audit(rosa, 'requisition.create', 'requisition', req1, { department: 'Housekeeping' }, iso(0, 8, 5));

    // ---------- Casa Azul (AZU) — light data ----------
    const azGarden = Number(insType.run(AZU, 'Garden Room', 'GR', 180, 2).lastInsertRowid);
    const azOcean = Number(insType.run(AZU, 'Ocean View', 'OV', 260, 2).lastInsertRowid);
    const azVilla = Number(insType.run(AZU, 'Beach Villa', 'BV', 520, 4).lastInsertRowid);
    const azRooms = new Map<string, number>();
    const azStates: [string, number, string, string][] = [
      ['1', azGarden, 'inspected', 'vacant'], ['2', azGarden, 'clean', 'occupied'], ['3', azGarden, 'dirty', 'vacant'],
      ['4', azGarden, 'clean', 'vacant'], ['5', azGarden, 'inspected', 'vacant'], ['6', azGarden, 'clean', 'vacant'],
      ['7', azOcean, 'clean', 'occupied'], ['8', azOcean, 'inspected', 'vacant'], ['9', azOcean, 'clean', 'vacant'],
      ['10', azOcean, 'inspected', 'vacant'], ['11', azVilla, 'clean', 'vacant'], ['12', azVilla, 'inspected', 'vacant'],
    ];
    for (const [num, type, hk, occ] of azStates) {
      azRooms.set(num, Number(insRoom.run(AZU, type, num, 1, hk, occ, 0, null).lastInsertRowid));
    }
    const gCam = mkGuest('Camila', 'Torres');
    const gRio = mkGuest('Riordan', 'Walsh');
    const gPil = mkGuest('Pilar', 'Mendez', 1);
    insRes.run(AZU, 'CA-9001', gCam, azGarden, azRooms.get('2')!, 'checked_in', day(-2), day(1), 2, 0, 180, 'direct', '', iso(2, 15, 0), null, iso(10));
    insRes.run(AZU, 'CA-9002', gRio, azOcean, azRooms.get('7')!, 'checked_in', day(-1), day(2), 2, 1, 260, 'ota', '', iso(1, 16, 0), null, iso(8));
    insRes.run(AZU, 'CA-9003', gPil, azVilla, null, 'booked', day(0), day(4), 3, 1, 520, 'direct', 'VIP repeat guest', null, null, iso(5));
    insTicket.run(AZU, null, 'Pool', 'Pool pump pressure low', 'Backwash needed; check impeller.', 'general', 'high', 'open', 0, isabel, null, null, null, null, iso(0, 9, 0));
    insTask.run(AZU, azRooms.get('3')!, 'checkout_clean', 'pending', 'normal', null, day(0), '', null, null, null, null, null, null, isabel, iso(0, 8, 0));
    const azLoc = Number(insLoc.run(AZU, 'Main Store', 'store').lastInsertRowid);
    const vIsland = Number(insVendor.run(AZU, 'Island Provisions', 'Berta Ruiz', 'berta@islandprov.example', '+52 555 0133', 'Net 15').lastInsertRowid);
    const azTowel = Number(insItem.run(AZU, catLinen, 'Beach Towel', 'AZU-LIN-001', 'each', 11, 120, 60, 80, vIsland).lastInsertRowid);
    const azWater = Number(insItem.run(AZU, catBev, 'Agua Mineral 600ml', 'AZU-BEV-001', 'bottle', 0.5, 300, 120, 240, vIsland).lastInsertRowid);
    const azSun = Number(insItem.run(AZU, catAmenity, 'Aloe Sun Lotion', 'AZU-AME-001', 'each', 3.2, 80, 30, 60, vIsland).lastInsertRowid);
    for (const [itemId, qty] of [[azTowel, 95], [azWater, 210], [azSun, 24]] as [number, number][]) {
      insMove.run(AZU, itemId, azLoc, qty, 'adjust', 0, 'Opening stock count', 'manual', null, null, isabel, iso(20, 8, 0));
      insStock.run(itemId, azLoc, qty);
    }
    void amelia; void grace; void lena; void diego;
  });
}
