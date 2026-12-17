package com.erppos.backend.e2e;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.filter.OncePerRequestFilter;
import javax.sql.DataSource;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/** Fixed commercial allowlist exists only in the independently attested ephemeral test application. */
public final class RecoveryQaFilter extends OncePerRequestFilter {
    public static final String DIAG="/api/v1/health/recovery-e2e";
    private final E2eQaConfiguration.Identity id;private final DataSource ds;private final AtomicBoolean ready;
    private final ObjectMapper json;private final AtomicInteger denied=new AtomicInteger();
    private final RecoverySessionQaPolicy sessions;
    private final AtomicInteger sessionPolicyDenials = new AtomicInteger();
    private static final int MAX_DENIAL_RECORDS=32;
    private static final Set<String> ROUTE_LITERALS=Set.of("api","v1","auth","login","logout","me","warehouses",
            "billing","series","documents","from-sale","send","sign","generate-xml","sales","operations","cancel",
            "quotes","convert-to-sale","cash-registers","current","open","close","administrative-close","issuance-status","pos","products","search","lookup",
            "snapshot","session","inventory","stock","categories","units","customers","users","settings","dashboard","summary","payments","reports",
            "adjustments","admin","approve","binary-import","brands","catalog","company-profile","confirm","confirm-file","db",
            "ecommerce-admin","electronic-documents","evidence-readiness","execute","health","history","import","initial-stock",
            "integrations","inventory-movements","kardex","list-items","low-stock","mark-published","online-categories","online-profile",
            "online-profile-status","online-profiles","outbox-events","preview","price-override","primary-asset","primary-images",
            "publication-validation","publish","purchase-orders","purchases","receive","retry","seo","sitemap","status","stocks",
            "storefront","suppliers","template","test-data-cleanup","top-products","transfers","unpublish","upload","v2","void","xml");
    private final List<Map<String,Object>> denialRecords=new ArrayList<>();
    public RecoveryQaFilter(E2eQaConfiguration.Identity id,DataSource ds,AtomicBoolean ready,ObjectMapper json,
                            RecoverySessionQaPolicy sessions) {
        this.id=id;this.ds=ds;this.ready=ready;this.json=json;this.sessions=sessions;
    }
    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain)throws IOException,ServletException{
        response.setHeader("X-QA-Run-Id",id.runId());response.setHeader("X-QA-Recovery","enforced");response.setHeader("Cache-Control","no-store");
        String path=request.getRequestURI();
        if("GET".equals(request.getMethod())&&(path.equals(DIAG)||path.equals(DIAG+"/snapshot"))){
            try{
                try(var c=ds.getConnection()){id.verifyConnection(c);}
                response.setContentType("application/json");response.setStatus(ready.get()?200:503);
                if(!ready.get())return;
                var jdbc=new JdbcTemplate(ds);
                if(path.equals(DIAG)){
                    var data=new LinkedHashMap<String,Object>();data.put("runId",id.runId());data.put("database",id.database());data.put("dbUser",id.dbUser());
                    data.put("systemId",id.systemId());data.put("markerMatched",true);data.put("ready",true);data.put("filter","recovery-enforced");
                    data.put("pid",ProcessHandle.current().pid());data.put("proxyRunId",Objects.toString(request.getHeader("X-QA-Proxy-Run"),""));data.put("denied",denied.get());
                    data.put("denialRecords",denialRecords());data.put("denialRecordsTruncated",denied.get()>MAX_DENIAL_RECORDS);
                    var cases=jdbc.queryForList("""
                        select u.username,u.id as actor_id,c.id as cash_id,p.id as product_id,p.name as product_name,sb.warehouse_id,
                        (select id from quotes where created_by=u.username limit 1) as quote_id
                        from users u join cash_register_sessions c on c.opened_by_user_id=u.id
                        join products p on p.sku='RA-'||?||'-'||substring(u.username from '[0-9]+$')
                        join stock_balances sb on sb.product_id=p.id where u.active order by u.username
                        """,id.runId());
                    String username=id.username()+"_"+RecoverySessionQaPolicy.FIXTURE;
                    data.put("sessionCase",cases.stream().filter(c -> username.equals(c.get("username"))).findFirst().orElseThrow());
                    data.put("sessionPolicyDenials",sessionPolicyDenials.get());
                    // COMM-RECOVERY-2: the administrative-close fixture is exposed apart (like the session case) so the runner's exact
                    // ten-case precondition and its resource-reuse check keep their meaning.
                    String adminCloseUser=id.username()+"_"+RecoveryQaConfiguration.ADMIN_CLOSE_FIXTURE;
                    data.put("adminCloseCase",cases.stream().filter(c -> adminCloseUser.equals(c.get("username"))).findFirst().orElseThrow());
                    data.put("cases",cases.stream().filter(c -> !username.equals(c.get("username")) && !adminCloseUser.equals(c.get("username"))).toList());
                    data.put("series",jdbc.queryForList("select id,document_type,series,current_number from billing_series where active and environment='LOCAL' order by id"));
                    json.writeValue(response.getOutputStream(),data);
                }else{
                    int fixture=Integer.parseInt(request.getParameter("case"));if(fixture<1||fixture>RecoveryQaConfiguration.ADMIN_CLOSE_FIXTURE)throw new IllegalArgumentException();
                    String user=id.username()+"_"+fixture;
                    var data=new LinkedHashMap<String,Object>(jdbc.queryForMap("""
                        select c.id as cash_id,c.status as cash_status,c.expected_cash_amount,c.counted_amount,c.difference_amount,
                        c.close_mode,c.close_reason,(select cu.username from users cu where cu.id=c.closed_by_user_id) as closed_by_username,
                        (select count(*) from sales s where s.cash_register_session_id=c.id) as sales,
                        (select count(*) from sale_payments sp join sales s on s.id=sp.sale_id where s.cash_register_session_id=c.id) as payments,
                        (select coalesce(sum(sp.amount),0) from sale_payments sp join sales s on s.id=sp.sale_id where s.cash_register_session_id=c.id) as paid,
                        (select coalesce(sum(s.change_amount),0) from sales s where s.cash_register_session_id=c.id and s.status='COMPLETED') as cash_change,
                        (select count(*) from inventory_movements m where m.product_id=p.id and m.reference_type='SALE') as movements,
                        (select coalesce(sum(m.quantity),0) from inventory_movements m where m.product_id=p.id and m.reference_type='SALE') as movement_quantity,
                        (select quantity from stock_balances where product_id=p.id limit 1) as stock,
                        (select count(*) from electronic_documents d join sales s on s.id=d.sale_id where s.cash_register_session_id=c.id) as documents,
                        (select converted_sale_id from quotes where created_by=u.username limit 1) as quote_sale_id
                        from users u join cash_register_sessions c on c.opened_by_user_id=u.id
                        join products p on p.sku=? where u.username=?
                        ""","RA-"+id.runId()+"-"+fixture,user));
                    String operation=request.getParameter("operationId");
                    if(operation!=null){
                        UUID uuid=UUID.fromString(operation);
                        var rows=jdbc.queryForList("""
                            select o.operation_id,o.state,o.sale_id,o.request_hash,o.intent_hash,o.original_cash_session_id,o.origin,o.quote_id,
                            o.command_snapshot::text,o.quote_snapshot::text,o.receipt_intent::text,o.document_id,
                            d.document_type,d.status as document_status,d.billing_series_id,d.customer_name,d.customer_document,
                            d.full_number,(select current_number from billing_series where id=d.billing_series_id) as next_number
                            from sale_operations o join users u on u.id=o.actor_user_id left join electronic_documents d on d.id=o.document_id
                            where u.username=? and o.operation_id=?
                            """,user,uuid);
                        data.put("operation",rows.isEmpty()?null:rows.get(0));
                    }
                    data.put("runId",id.runId());json.writeValue(response.getOutputStream(),data);
                }
            }catch(Exception ex){response.setStatus(503);}return;
        }
        if(!ready.get()){response.setStatus(503);return;}
        if(RecoverySessionQaPolicy.reserved(path)){
            if(sessions==null || !sessions.allows(request)){
                sessionPolicyDenials.incrementAndGet();
                response.setStatus(405);
                response.setContentType("application/json");
                response.getWriter().write("{\"code\":\"QA_SESSION_ROUTE_DENIED\"}");
                return;
            }
            chain.doFilter(request,response);
            return;
        }
        if(!allowed(request.getMethod(),path,request.getQueryString())){int sequence=denied.incrementAndGet();recordDenial(sequence,request.getMethod(),path);response.setStatus(405);response.setContentType("application/json");response.getWriter().write("{\"code\":\"QA_RECOVERY_DENIED\"}");return;}
        chain.doFilter(request,response);
    }
    private synchronized void recordDenial(int sequence,String method,String path){
        if(denialRecords.size()<MAX_DENIAL_RECORDS)denialRecords.add(Map.of("sequence",sequence,
                "method",Set.of("GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS").contains(method)?method:"OTHER",
                "route",routeTemplate(path)));
    }
    synchronized List<Map<String,Object>> denialRecords(){return List.copyOf(denialRecords);}
    static String routeTemplate(String path){
        // Closed vocabulary: unknown names, encoded data, identifiers and query values can never be emitted.
        StringBuilder route=new StringBuilder();
        for(String segment:path.split("[?#]",2)[0].split("/")){
            if(segment.isEmpty())continue;
            String safe=ROUTE_LITERALS.contains(segment)?segment:segment.matches("[0-9]+")?"{id}"
                    :segment.matches("[0-9a-fA-F-]{36}")?"{uuid}":"{segment}";
            if(route.length()+safe.length()+1>160)return "/{truncated}";
            route.append('/').append(safe);
        }
        return route.isEmpty()?"/":route.toString();
    }
    static boolean allowed(String method,String path){return allowed(method,path,null);}
    /** SEC-SESSION-1C: the exact logout (no query string) is allowed so the gate can prove real revocation. */
    static boolean allowed(String method,String path,String query){
        if("POST".equals(method)&&"/api/v1/auth/logout".equals(path))return query==null;
        if("POST".equals(method))return Set.of("/api/v1/auth/login","/api/v1/sales","/api/v1/sales/operations").contains(path)
                ||path.matches("/api/v1/sales/operations/[0-9a-fA-F-]{36}/cancel")
                ||path.matches("/api/v1/billing/documents/from-sale/[0-9]+")
                ||path.matches("/api/v1/quotes/[0-9]+/convert-to-sale")||path.matches("/api/v1/cash-registers/[0-9]+/close")
                // COMM-RECOVERY-2: the only new write is the administrative close of one numbered cash (no query string).
                ||(query==null&&path.matches("/api/v1/cash-registers/[0-9]+/administrative-close"));
        if(!"GET".equals(method))return false;
        return Set.of("/api/v1/auth/me","/api/v1/auth/session","/api/v1/warehouses","/api/v1/billing/series","/api/v1/cash-registers/current",
                "/api/v1/pos/products/search","/api/v1/pos/products/lookup","/api/v1/pos/products/snapshot","/api/v1/products",
                "/api/v1/sales","/api/v1/sales/today","/api/v1/sales/operations","/api/v1/quotes","/api/v1/billing/documents","/api/v1/inventory/stocks",
                // COMM-RECOVERY-2: fiscal capability read (no data) and the supervision list R0 of all cash sessions.
                "/api/v1/billing/issuance-status","/api/v1/cash-registers").contains(path)
                ||path.matches("/api/v1/cash-registers/[0-9]+/operations")
                ||path.matches("/api/v1/(quotes|sales|cash-registers)/[0-9]+")
                ||path.matches("/api/v1/sales/operations/[0-9a-fA-F-]{36}");
    }
}
