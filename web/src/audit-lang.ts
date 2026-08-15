/** Turn audit actions + details JSON into a readable ledger line. */
export function describeAudit(action: string, detailsJson: string): string {
  let d: Record<string, unknown> = {};
  try { d = JSON.parse(detailsJson); } catch { /* leave empty */ }
  const room = d.room ? `room ${d.room}` : '';
  const item = typeof d.item === 'string' ? d.item : '';

  switch (action) {
    case 'reservation.create': return `booked ${String(d.confirmation ?? 'a reservation')} (${String(d.check_in ?? '')} → ${String(d.check_out ?? '')})`;
    case 'reservation.assign_room': return `assigned ${room}`;
    case 'reservation.check_in': return d.override ? `checked a guest in to ${room} with an override` : `checked a guest in to ${room}`;
    case 'reservation.check_out': return `checked a guest out of ${room}`;
    case 'reservation.cancel': return 'cancelled a reservation';
    case 'room.hk_status': return `marked ${room} ${String(d.to ?? '')}`;
    case 'room.inspected': return `marked ${room} inspected`;
    case 'room.out_of_order': return `took ${room} out of order — ${String(d.reason ?? '')}`;
    case 'room.return_to_service': return `returned ${room} to service`;
    case 'hk.task_create': return `queued a ${String(d.type ?? 'clean').replace('_', ' ')} for ${room}`;
    case 'hk.task_assign': return 'reassigned a housekeeping task';
    case 'hk.task_start': return 'started a room clean';
    case 'hk.task_complete': return `finished cleaning ${room}`;
    case 'hk.inspection_pass': return `passed inspection on ${room}`;
    case 'hk.inspection_fail': return `failed inspection on ${room}`;
    case 'maintenance.create': return `reported “${String(d.title ?? 'an issue')}”${room ? ` in ${room}` : ''}${d.ooo ? ' (room out of order)' : ''}`;
    case 'maintenance.update': return 'updated a work order';
    case 'maintenance.resolve': return d.returned_room ? `resolved a work order — room ${d.returned_room} back in service` : 'resolved a work order';
    case 'maintenance.close': return 'closed a work order';
    case 'inventory.receive': return `received ${String(d.delta ?? '')} × ${item}`;
    case 'inventory.consume': return `logged usage of ${item}`;
    case 'inventory.waste': return `wrote off ${item} — ${String(d.reason ?? '')}`;
    case 'inventory.adjust': return `adjusted ${item} (${String(d.reason ?? '')})`;
    case 'inventory.count': return `counted ${item}`;
    case 'inventory.transfer': return `moved ${String(d.qty ?? '')} × ${item} from ${String(d.from ?? '')} to ${String(d.to ?? '')}`;
    case 'po.create': return `drafted a PO for ${String(d.vendor ?? 'a vendor')}`;
    case 'po.submit': return `sent ${String(d.po ?? 'a PO')} for approval`;
    case 'po.approve': return `approved ${String(d.po ?? 'a PO')} ($${Number(d.total ?? 0).toLocaleString()})`;
    case 'po.receive': return `received a delivery against ${String(d.po ?? 'a PO')}`;
    case 'po.cancel': return `cancelled ${String(d.po ?? 'a PO')}`;
    case 'requisition.create': return `requested supplies for ${String(d.department ?? 'a department')}`;
    case 'requisition.approve': return 'approved a requisition';
    case 'requisition.reject': return 'rejected a requisition';
    case 'requisition.fulfill': return 'fulfilled a requisition from the store';
    case 'requisition.convert': return 'converted a requisition into a PO';
    case 'user.create': return `added ${String(d.name ?? 'a teammate')} (${String(d.role ?? '')})`;
    case 'user.update': return 'updated a teammate';
    case 'auth.login': return 'signed in';
    default: return action.replace('.', ' — ');
  }
}

export const ENTITY_LABELS: Record<string, string> = {
  reservation: 'Reservations',
  room: 'Rooms',
  hk_task: 'Housekeeping',
  ticket: 'Maintenance',
  item: 'Inventory',
  po: 'Purchase orders',
  requisition: 'Requisitions',
  user: 'Team',
};
