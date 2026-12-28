import json,subprocess,math,os
bot=os.path.join(os.path.dirname(__file__),'..','main.ts')
def run():
 p=subprocess.Popen(['node',bot],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
 def send(o): p.stdin.write(json.dumps(o)+'\n');p.stdin.flush()
 syms=['AAA','BBB','CCC','DDD','EEE']
 send({"type":"hello","symbols":[{"symbol":s,"price_scale":9,"qty_scale":6} for s in syms],"capital":{"quote_scale":6},"caps":{"max_weight_bps":2500,"max_orders_per_bar":16},"fees":{"min_notional_quote_units":"1000000"},"warmup_bars":0})
 orders=0
 for seq in range(72):
  bars=[]
  for i,s in enumerate(syms):
   price=int((1+0.01*math.sin(seq/5+i)+seq*0.001*(i-1))*1e9)
   bars.append({"symbol":s,"c":str(price)})
  send({"type":"batch","seq":seq,"bars":bars,"fills":[],"account":{"cash_quote_units":"10000000000","positions":[],"equity_quote_units":"10000000000"}})
  r=json.loads(p.stdout.readline()); assert r['seq']==seq; orders+=len(r['orders'])
 p.stdin.close();p.wait(timeout=10);return orders
a=run();b=run();assert a==b and a>0;print(f'synthetic OK orders={a} deterministic')
