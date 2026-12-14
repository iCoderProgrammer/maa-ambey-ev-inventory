package openingstock_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/iCoderProgrammer/maa-ambey-ev-inventory/internal/modules/access"
	"github.com/iCoderProgrammer/maa-ambey-ev-inventory/internal/modules/ageing"
	"github.com/iCoderProgrammer/maa-ambey-ev-inventory/internal/modules/openingstock"
	"github.com/iCoderProgrammer/maa-ambey-ev-inventory/internal/modules/vehicles"
)

// E-07 × G-07: committed opening stock ages from its APPROVED received date, in
// the list, the band and age filters and the ageing summary — the SQL paths, not
// only the detail. Units are placed on both edges of every band of the CURRENT
// configuration (read from the database, never assumed), plus one held since
// 2000-01-01. A batch whose dates were not approved has no age. The fixture's
// posted goods-receipt unit (CH-EXIST, received 2026-01-15) keeps its GRN
// origin, and the summary reconciles across both origins. Business date:
// 2026-06-30 (Asia/Kolkata), the harness clock.
func TestCommittedOpeningStockAgesFromItsApprovedDate(t *testing.T) {
	c := setupCommit(t, commitLimits)
	ctx := context.Background()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	loc, _ := time.LoadLocation(ageing.DefaultTimeZone)
	cal, err := ageing.NewCalendar(ageing.DefaultTimeZone, func() time.Time { return time.Date(2026, 6, 30, 12, 0, 0, 0, loc) })
	if err != nil {
		t.Fatal(err)
	}
	asvc := ageing.NewService(ageing.NewPGStore(c.pool), cal, log)
	set, err := asvc.CurrentBands(ctx)
	if err != nil || set == nil || len(set.Bands) == 0 {
		t.Fatalf("no band configuration: %v %+v", err, set)
	}
	today := cal.Today()

	// Ages on both edges of every band (adjacent bands: max of one, min of the next).
	var ages []int
	seen := map[int]bool{}
	add := func(age int) {
		if !seen[age] {
			seen[age] = true
			ages = append(ages, age)
		}
	}
	for _, b := range set.Bands {
		add(b.MinDays)
		if b.MaxDays != nil {
			add(*b.MaxDays)
		}
	}
	held, _ := ageing.ParseDate("2000-01-01")
	add(ageing.DaysBetween(held, today))
	dateOf := func(age int) string { return today.AddDate(0, 0, -age).Format(time.DateOnly) }
	chassisOf := func(age int) string { return "AG-" + strconv.Itoa(age) }
	var rows []string
	for _, age := range ages {
		rows = append(rows, row("Brand A", "MA", "STD", "", chassisOf(age), "", "L1", "AVAILABLE", dateOf(age), "Showroom register", "", "90000"))
	}

	b := c.previewOf(t, csvFile(rows...), "upload-key-ag-1")
	if b.Summary.ValidRows != len(ages) {
		t.Fatalf("preview: %+v", b.Summary)
	}
	c.approve(t, b.ID, true)
	var res openingstock.CommitResult
	expect(t, c.h.post(&c.committer, "/opening-stock-imports/"+b.ID+"/commit", nil, "commit-key-ag-1"), http.StatusCreated, &res)
	if res.UnitsCreated != len(ages) {
		t.Fatalf("commit: %+v", res)
	}
	// A second batch whose received dates were NOT approved.
	nb := c.previewOf(t, csvFile(row("Brand A", "MA", "STD", "", "NA-1", "", "L1", "AVAILABLE", dateOf(45), "Showroom register", "", "90000")),
		"upload-key-ag-2")
	c.approve(t, nb.ID, false)
	var nres openingstock.CommitResult
	expect(t, c.h.post(&c.committer, "/opening-stock-imports/"+nb.ID+"/commit", nil, "commit-key-ag-2"), http.StatusCreated, &nres)

	// The database holds the file's date as the unit's origin; no receipt is invented.
	for _, age := range ages {
		var date, src string
		var grn *string
		if err := c.pool.QueryRow(ctx, `SELECT to_char(received_date, 'YYYY-MM-DD'), source_type, goods_receipt_id::text
			FROM vehicle_units WHERE chassis_normalised = $1 AND opening_stock_batch_id = $2`, chassisOf(age), b.ID).Scan(&date, &src, &grn); err != nil {
			t.Fatal(err)
		}
		if date != dateOf(age) || src != "OPENING_STOCK" || grn != nil {
			t.Errorf("age %d: received %s source %s receipt %v", age, date, src, grn)
		}
	}

	vsvc := vehicles.NewService(vehicles.NewPGStore(c.pool), log).WithAgeing(asvc)
	viewer := access.NewAccess(c.ids["committer"], nil, []string{access.PermVehicleUnitView, access.PermAllLocations}, nil, false)
	list := func(q vehicles.ListQuery) vehicles.Page[vehicles.Unit] {
		t.Helper()
		q.Limit = "100"
		p, err := vsvc.List(ctx, viewer, q)
		if err != nil {
			t.Fatalf("list %+v: %v", q, err)
		}
		return p
	}

	// The list: each unit aged from its opening-stock date, in the band the configuration gives.
	page := list(vehicles.ListQuery{Query: "AG-"})
	if page.Total != len(ages) {
		t.Fatalf("list: %d units, want %d", page.Total, len(ages))
	}
	perBand := map[string]int{}
	for _, u := range page.Items {
		if u.ChassisNumber == nil {
			t.Fatal("no chassis")
		}
		age, err := strconv.Atoi((*u.ChassisNumber)[len("AG-"):])
		if err != nil {
			t.Fatal(err)
		}
		want, ok := set.For(age)
		if !ok {
			t.Fatalf("age %d has no band", age)
		}
		perBand[want.Key]++
		a := u.Ageing
		if a.Status != ageing.StatusAged || a.OriginSource == nil || *a.OriginSource != ageing.SourceOpeningStock ||
			a.OriginDate == nil || *a.OriginDate != dateOf(age) || a.AgeDays == nil || *a.AgeDays != age ||
			u.AgeDays == nil || *u.AgeDays != age || a.BandKey == nil || *a.BandKey != want.Key || a.AsOf != "2026-06-30" {
			t.Errorf("age %d: %+v (ageDays %v)", age, a, u.AgeDays)
		}
	}

	// Band filter (server-side SQL): exactly the units of that band.
	for _, band := range set.Bands {
		if got := list(vehicles.ListQuery{Query: "AG-", AgeingBand: band.Key}).Total; got != perBand[band.Key] {
			t.Errorf("band %s: %d units, want %d", band.Key, got, perBand[band.Key])
		}
	}
	// Age filters on an exact boundary: only that unit.
	for _, age := range ages {
		s := strconv.Itoa(age)
		p := list(vehicles.ListQuery{Query: "AG-", MinAgeDays: s, MaxAgeDays: s})
		if p.Total != 1 || p.Items[0].ChassisNumber == nil || *p.Items[0].ChassisNumber != chassisOf(age) {
			t.Errorf("minAgeDays=maxAgeDays=%d: %d units", age, p.Total)
		}
	}
	if _, err := vsvc.List(ctx, viewer, vehicles.ListQuery{MaxAgeDays: "36501"}); err == nil {
		t.Error("maxAgeDays above the supported maximum (36500) was accepted")
	}

	// Not approved: no age, no band, counted as missing — never zero, never invented.
	na := list(vehicles.ListQuery{Query: "NA-1"})
	if na.Total != 1 || na.Items[0].Ageing.Status != ageing.StatusMissingOrigin || na.Items[0].AgeDays != nil ||
		na.Items[0].Ageing.BandKey != nil || na.Items[0].Ageing.MissingReason == nil ||
		*na.Items[0].Ageing.MissingReason != ageing.ReasonOpeningNotApproved {
		t.Errorf("dates not approved: %+v", na.Items)
	}
	if got := list(vehicles.ListQuery{Query: "NA-1", OriginStatus: "MISSING"}).Total; got != 1 {
		t.Errorf("originStatus=MISSING: %d", got)
	}
	if got := list(vehicles.ListQuery{Query: "NA-1", OriginStatus: "KNOWN"}).Total; got != 0 {
		t.Errorf("originStatus=KNOWN: %d", got)
	}

	// The goods-receipt unit keeps its GRN origin (2026-01-15) next to opening stock.
	grnUnits := list(vehicles.ListQuery{Query: "CH-EXIST"})
	grnAge := ageing.DaysBetween(time.Date(2026, 1, 15, 0, 0, 0, 0, time.UTC), today)
	if grnUnits.Total != 1 {
		t.Fatalf("CH-EXIST: %d", grnUnits.Total)
	}
	g := grnUnits.Items[0].Ageing
	grnBand, _ := set.For(grnAge)
	if g.Status != ageing.StatusAged || *g.OriginSource != ageing.SourceGRN || *g.OriginDate != "2026-01-15" || *g.AgeDays != grnAge ||
		*g.BandKey != grnBand.Key {
		t.Errorf("GRN unit: %+v (want age %d)", g, grnAge)
	}
	d, err := vsvc.GetDetail(ctx, viewer, grnUnits.Items[0].ID)
	if err != nil || d.Source.Type != "GOODS_RECEIPT" || d.Source.GoodsReceiptID == nil || d.Source.OpeningStockBatchID != nil {
		t.Errorf("GRN unit source: %+v %v", d.Source, err)
	}

	// The summary over everything reconciles: each unit counted once, bands = aged units.
	sum, err := vsvc.AgeingSummary(ctx, viewer, vehicles.ListQuery{})
	if err != nil {
		t.Fatal(err)
	}
	perBand[grnBand.Key]++
	var units int
	if err := c.pool.QueryRow(ctx, `SELECT count(*) FROM vehicle_units`).Scan(&units); err != nil {
		t.Fatal(err)
	}
	banded := 0
	for _, bc := range sum.Bands {
		banded += bc.Count
		if bc.Count != perBand[bc.Key] {
			t.Errorf("summary band %s: %d, want %d", bc.Key, bc.Count, perBand[bc.Key])
		}
	}
	if sum.Total != units || sum.Total != len(ages)+2 || sum.WithOrigin != len(ages)+1 || sum.MissingOrigin != 1 ||
		banded != sum.WithOrigin || sum.Unbanded != 0 || sum.MissingByReason[ageing.ReasonOpeningNotApproved] != 1 ||
		sum.AsOf != "2026-06-30" {
		t.Errorf("summary: %+v (units %d, banded %d)", sum, units, banded)
	}
	// The opening-stock commit wrote exactly one movement per unit (no duplicate, nothing aged twice).
	var movements int
	if err := c.pool.QueryRow(ctx, `SELECT count(*) FROM stock_movements m JOIN vehicle_units v ON v.id = m.vehicle_unit_id
		WHERE v.opening_stock_batch_id IN ($1, $2)`, b.ID, nb.ID).Scan(&movements); err != nil {
		t.Fatal(err)
	}
	if movements != len(ages)+1 {
		t.Errorf("movements: %d, want %d", movements, len(ages)+1)
	}
}
