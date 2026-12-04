/**
 * Account.gs — statement, overdue list, payments and cash report
 * (docs/09 §1.2–1.3, §4).
 *
 * `AccountItems` are the charges (statement); `Payments` are the till. Each
 * payment settles exactly one item, in full (no partial payments in the MVP).
 * Payments are append-only; receipt numbers are consecutive integers computed
 * under the script lock.
 */

var CONCEPT_BY_ITEM_TYPE_ = { PLAN_FEE: 'MONTHLY_DUE', DROP_IN: 'DROP_IN', ADJUSTMENT: 'OTHER' };

function requireItem_(db, accountItemId) {
  return requireFound_(findBy_(db.items(), 'accountItemId', accountItemId),
    'No existe el cobro "' + accountItemId + '"');
}

function itemDtoWithReceipt_(item, today, receipts) {
  return toAccountItemDto_(item, today, item.paymentId ? receipts[item.paymentId] : null);
}

// ---------------------------------------------------------------- routes

/** account.statement — STAFF any student; STUDENT only their own (from the token). */
function accountStatement(data, ctx) {
  var studentId = ctx.session.role === 'STUDENT' ? str_(ctx.session.sid) : str_(data.studentId);
  if (!studentId) {
    if (ctx.session.role === 'STUDENT') throw new AppError('FORBIDDEN', 'Tu usuario no tiene ficha de estudiante');
    throw new AppError('VALIDATION_ERROR', 'Falta el estudiante');
  }
  var db = mvpDb_();
  var today = todayIso_();
  var student = requireStudent_(db, studentId);
  var receipts = receiptNumbersByPaymentId_(db);

  var items = db.items().filter(function (i) { return i.studentId === studentId; });
  items.sort(function (a, b) {
    return String(b.dueDate).localeCompare(String(a.dueDate)) ||
      String(b.createdAt).localeCompare(String(a.createdAt));
  });

  return toAccountStatementDto_(student,
    membershipDto_(db, currentMembership_(db, studentId), today),
    items.map(function (i) { return itemDtoWithReceipt_(i, today, receipts); }));
}

/** account.overdue — OPEN items past their due date, most days late first. */
function accountOverdue() {
  var db = mvpDb_();
  var today = todayIso_();
  var students = db.students();
  var rows = [];
  db.items().forEach(function (item) {
    if (item.status !== 'OPEN' || daysOverdue_(item.dueDate, today) <= 0) return;
    var m = item.membershipId ? findBy_(db.memberships(), 'membershipId', item.membershipId) : null;
    if (!m) m = currentMembership_(db, item.studentId);
    var group = m ? findBy_(db.groups(), 'groupId', m.groupId) : null;
    rows.push(toOverdueRowDto_(toAccountItemDto_(item, today, null), students[item.studentId],
      group ? group.name : null));
  });
  return sortOverdue_(rows);
}

/**
 * account.markPaid — settles an OPEN item in full. For a PLAN_FEE it renews:
 * previous membership SUPERSEDED, new one from today in the same group and
 * plan, next PLAN_FEE OPEN.
 */
function accountMarkPaid(data, ctx) {
  var accountItemId = requireText_(data.accountItemId, 'Falta el cobro');
  var payment = requirePayment_(data.payment);

  return withLock_(function () {
    var db = mvpDb_();
    var today = todayIso_();
    var now = nowIso_();
    var actor = ctx.session.sub;

    var item = requireItem_(db, accountItemId);
    if (item.status !== 'OPEN') throw new AppError('ITEM_NOT_OPEN', 'Este cobro ya no está pendiente');
    if (payment.amountCop !== item.amountCop) {
      throw new AppError('AMOUNT_MISMATCH', 'El monto debe ser ' + item.amountCop + ' COP');
    }

    var paid = recordPayment_(db, {
      studentId: item.studentId, accountItemId: item.accountItemId,
      concept: CONCEPT_BY_ITEM_TYPE_[item.itemType] || 'OTHER', payment: payment, receivedBy: actor
    });
    updateRow_('AccountItems', item._row, { status: 'PAID', paymentId: paid.paymentId, updatedAt: now });
    var paidItem = Object.assign({}, item, { status: 'PAID', paymentId: paid.paymentId });

    var membershipDto = null;
    var nextDueDto = null;
    var previous = item.itemType === 'PLAN_FEE'
      ? (item.membershipId ? findBy_(db.memberships(), 'membershipId', item.membershipId) : null) ||
        currentMembership_(db, item.studentId)
      : null;

    if (previous && previous.status !== 'WITHDRAWN') {
      var plan = findBy_(db.plans(), 'planId', previous.planId);
      var group = findBy_(db.groups(), 'groupId', previous.groupId);
      var validityDays = plan ? plan.validityDays : MVP_RULES.PLAN_VALIDITY_DAYS;
      var endsOn = membershipEndsOn_(today, validityDays);
      if (previous.status === 'ACTIVE') {
        updateRow_('Memberships', previous._row, { status: 'SUPERSEDED', updatedAt: now });
      }
      var created = appendMembership_({
        studentId: item.studentId, planId: previous.planId, groupId: previous.groupId,
        startsOn: today, endsOn: endsOn,
        classesIncluded: plan && plan.planType === 'PACKAGE' ? plan.classesIncluded : null,
        paymentId: paid.paymentId, createdBy: actor
      });
      db.invalidate('memberships');

      var nextStart = isoAddDays_(endsOn, 1);
      var nextEnd = membershipEndsOn_(nextStart, validityDays);
      var nextDue = appendAccountItem_({
        studentId: item.studentId, membershipId: created.membershipId, itemType: 'PLAN_FEE',
        description: planFeeDescription_(plan, group, nextStart, nextEnd),
        amountCop: plan ? plan.priceCop : item.amountCop,
        dueDate: nextStart, periodStart: nextStart, periodEnd: nextEnd, status: 'OPEN'
      });
      membershipDto = membershipDto_(db,
        findBy_(db.memberships(), 'membershipId', created.membershipId), today);
      nextDueDto = toAccountItemDto_(nextDue, today, null);
    }

    audit_('ACCOUNT_ITEM', item.accountItemId, 'MARK_PAID', actor, {
      paymentId: paid.paymentId, receiptNumber: paid.receiptNumber, amountCop: paid.amountCop,
      renewedMembershipId: membershipDto ? membershipDto.membershipId : null
    }, MVP_SOURCE_);

    return toMarkPaidResultDto_(toAccountItemDto_(paidItem, today, paid.receiptNumber),
      receiptDto_(db, paid, paidItem), membershipDto, nextDueDto);
  });
}

/**
 * account.voidItem — cancels an OPEN item with a reason. With
 * `withdrawFromGroup`, the related membership becomes WITHDRAWN; if the
 * student is left without an ACTIVE membership they become INACTIVE (so a
 * later enrollment.complete can place them in another group).
 */
function accountVoidItem(data, ctx) {
  var accountItemId = requireText_(data.accountItemId, 'Falta el cobro');
  var reason = requireText_(data.reason, 'Falta el motivo de la anulación');
  var withdraw = data.withdrawFromGroup === true;

  return withLock_(function () {
    var db = mvpDb_();
    var today = todayIso_();
    var now = nowIso_();
    var actor = ctx.session.sub;

    var item = requireItem_(db, accountItemId);
    if (item.status !== 'OPEN') throw new AppError('ITEM_NOT_OPEN', 'Este cobro ya no está pendiente');
    updateRow_('AccountItems', item._row, { status: 'VOID', voidReason: reason, updatedAt: now });

    var withdrawnId = null;
    if (withdraw) {
      var m = (item.membershipId ? findBy_(db.memberships(), 'membershipId', item.membershipId) : null) ||
        currentMembership_(db, item.studentId);
      if (m && m.status !== 'WITHDRAWN') {
        updateRow_('Memberships', m._row, { status: 'WITHDRAWN', updatedAt: now });
        withdrawnId = m.membershipId;
        db.invalidate('memberships');
        var student = db.students()[item.studentId];
        if (student && !currentMembership_(db, item.studentId)) {
          updateRow_('Estudiantes', student._row, { studentStatus: 'INACTIVE', updatedAt: now });
        }
      }
    }

    audit_('ACCOUNT_ITEM', item.accountItemId, 'VOID_ITEM', actor,
      { reason: reason, withdrawnMembershipId: withdrawnId }, MVP_SOURCE_);

    return toAccountItemDto_(Object.assign({}, item, { status: 'VOID', voidReason: reason }), today, null);
  });
}

/** account.payments — receipts received in `[fromDate, toDate]` (Bogotá dates), by receipt number. */
function accountPayments(data) {
  var range = requireDateRange_(data, 366);
  var db = mvpDb_();
  var payments = db.payments().filter(function (p) {
    var day = String(p.receivedAt).substring(0, 10);
    return day >= range.from && day <= range.to;
  });
  payments.sort(function (a, b) { return (a.receiptNumber || 0) - (b.receiptNumber || 0); });
  return toCashReportDto_(payments.map(function (p) {
    return receiptDto_(db, p, findBy_(db.items(), 'accountItemId', p.accountItemId));
  }));
}
