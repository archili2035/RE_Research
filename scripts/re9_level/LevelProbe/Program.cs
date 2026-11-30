using ReeLib;using System.Text.Json;using System.Collections;using System.Numerics;
var root="E:/CodexPepo/RE_Research";var X="G:/_RE9_research/extract/natives/stm/";
ResourceRepository.LocalResourceRepositoryFolder=root+"/references/reelib-cache";ResourceRepository.DisableOnlineUpdater=true;
var parser=new RszParser(root+"/references/rszre9.json");parser.ReadPatch(root+"/references/rszre9_patch.json");var option=new RszFileOption(GameName.re9,parser);
var jo=new JsonSerializerOptions{WriteIndented=true,IncludeFields=true,NumberHandling=System.Text.Json.Serialization.JsonNumberHandling.AllowNamedFloatingPointLiterals};
object Value(object x,int depth=0){if(x is null)return null;if(x is RszInstance i){if(depth>30)return new{Ref=i.Index,Class=i.RszClass.name};var f=new Dictionary<string,object>();for(int k=0;k<i.Values.Length;k++)f[i.Fields[k].name]=Value(i.Values[k],depth+1);return new{Class=i.RszClass.name,Fields=f};}
 if(x is string||x.GetType().IsPrimitive||x is decimal)return x;if(x is Vector3 v)return new[]{v.X,v.Y,v.Z};if(x is Vector4 v4)return new[]{v4.X,v4.Y,v4.Z,v4.W};if(x is Quaternion q)return new[]{q.X,q.Y,q.Z,q.W};
 if(x is IEnumerable a)return a.Cast<object>().Select(v=>Value(v,depth+1)).ToArray();
 var t=x.GetType();if(t.IsValueType&&!t.IsEnum){var d=new Dictionary<string,object>();if(depth<40)foreach(var fi in t.GetFields(System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.Public))d[fi.Name]=Value(fi.GetValue(x),depth+1);if(d.Count>0)return d;}return x.ToString();}
var outDir=root+"/reports/RE9_levels/rhodes_1f/probe";Directory.CreateDirectory(outDir);
var mode=args.Length>0?args[0]:"user";
if(mode=="user"){foreach(var rel in args.Skip(1)){using var fh=new FileHandler(X+rel);using var f=new UserFile(option,fh);if(!f.Read())throw new Exception("read false");
 File.WriteAllText(outDir+"/"+Path.GetFileName(rel)+".json",JsonSerializer.Serialize(new{Path=rel,Objects=f.RSZ.ObjectList.Select(o=>Value(o)).ToArray()},jo));Console.WriteLine("ok "+rel);}}
if(mode=="mcolbounds"){var rows=new List<object>();foreach(var d in Directory.GetDirectories(X+"environment/layout/exec/st30")){foreach(var file in Directory.GetFiles(d,"*.mcol.*")){try{using var fh=new FileHandler(file);var f=new McolFile(fh);f.Read();var vs=f.bvh.vertices;if(vs.Count==0){rows.Add(new{File=Path.GetFileName(file),N=0});continue;}
 var mn=new Vector3(float.MaxValue);var mx=new Vector3(float.MinValue);foreach(var v in vs){mn=Vector3.Min(mn,v);mx=Vector3.Max(mx,v);}
 rows.Add(new{File=Path.GetFileName(file),V=vs.Count,T=f.bvh.triangles.Count,B=f.bvh.boxes.Count,C=f.bvh.capsules.Count,S=f.bvh.spheres.Count,Min=new[]{mn.X,mn.Y,mn.Z},Max=new[]{mx.X,mx.Y,mx.Z},Strings=f.bvh.stringTable.Take(6).Select(s=>s.main+"|"+s.sub).ToArray()});}catch(Exception e){rows.Add(new{File=Path.GetFileName(file),Err=e.Message});}}}
 File.WriteAllText(outDir+"/st30_mcol_bounds.json",JsonSerializer.Serialize(rows,jo));Console.WriteLine("blocks "+rows.Count);}
if(mode=="mcoldump"){foreach(var name in args.Skip(1)){var file=Directory.GetFiles(X+"environment/layout/exec/st30/"+name.Substring(0,8),name+".mcol.*")[0];using var fh=new FileHandler(file);var f=new McolFile(fh);f.Read();var b=f.bvh;
 File.WriteAllText(outDir+"/"+name+".mcol.json",JsonSerializer.Serialize(new{V=b.vertices.Select(v=>new[]{MathF.Round(v.X,3),MathF.Round(v.Y,3),MathF.Round(v.Z,3)}).ToArray(),T=b.triangles.Select(t=>new[]{t.posIndex1,t.posIndex2,t.posIndex3,t.info.layerIndex,t.info.partId}).ToArray(),Boxes=b.boxes.Select(x=>Value(x.box)).ToArray(),Strings=b.stringTable.Select(s=>s.main+"|"+s.sub).ToArray()},jo));Console.WriteLine("dump "+name+" v="+b.vertices.Count+" t="+b.triangles.Count);}}
if(mode=="scn"){foreach(var name in args.Skip(1)){var file=Directory.GetFiles(X+"environment/layout/exec/st30/"+name,name+".scn.*")[0];using var fh=new FileHandler(file);using var f=new ScnFile(option,fh);if(!f.Read())throw new Exception("read false");f.SetupGameObjects();
 var list=new List<object>();void Walk(ReeLib.Scn.ScnGameObject g,string p){var tr=g.Components.FirstOrDefault(c=>c.RszClass.name=="via.Transform");list.Add(new{Path=p+"/"+g.Name,Prefab=g.Prefab?.Path,Transform=tr==null?null:Value(tr),Components=g.Components.Select(c=>c.RszClass.name).ToArray()});foreach(var ch in g.Children)Walk(ch,p+"/"+g.Name);}
 foreach(var g in f.GameObjects)Walk(g,"");File.WriteAllText(outDir+"/"+name+".scn.json",JsonSerializer.Serialize(list,jo));Console.WriteLine("scn "+name+" "+list.Count);}}
if(mode=="msg"){foreach(var rel in args.Skip(1)){using var fh=new FileHandler(X+rel);var f=new MsgFile(fh);f.Read();
 File.WriteAllText(outDir+"/"+Path.GetFileName(rel)+".json",JsonSerializer.Serialize(f.Entries.Select(e=>new{e.Name,Guid=e.Guid.ToString(),En=e.GetMessage(ReeLib.Msg.Language.English),Zh=e.GetMessage(ReeLib.Msg.Language.SimplifiedChinese)}).ToArray(),new JsonSerializerOptions{WriteIndented=true,Encoder=System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping}));Console.WriteLine("msg "+f.Entries.Count);}}
if(mode=="slice"){float h=float.Parse(args[1],System.Globalization.CultureInfo.InvariantCulture);var segs=new List<object>();var boxes=new List<object>();
 foreach(var file in Directory.GetFiles(X+"environment/layout/exec/st30","*.mcol.*",SearchOption.AllDirectories)){using var fh=new FileHandler(file);var f=new McolFile(fh);f.Read();var b=f.bvh;var blk=Path.GetFileName(file).Split('.')[0];
  foreach(var t in b.triangles){var a=b.vertices[t.posIndex1];var c=b.vertices[t.posIndex2];var d=b.vertices[t.posIndex3];var pts=new List<Vector3>();
   void E(Vector3 p,Vector3 q){if((p.Y-h)*(q.Y-h)<0){var s=(h-p.Y)/(q.Y-p.Y);pts.Add(p+(q-p)*s);}}E(a,c);E(c,d);E(d,a);
   if(pts.Count==2){var L=t.info.layerIndex>=0&&t.info.layerIndex<b.stringTable.Count?b.stringTable[t.info.layerIndex].main:"";segs.Add(new object[]{MathF.Round(pts[0].X,3),MathF.Round(pts[0].Z,3),MathF.Round(pts[1].X,3),MathF.Round(pts[1].Z,3),blk,L});}}
  foreach(var o in b.boxes){var m=o.box.Coord;var e=o.box.Extent;var cy=m.m31;var hy=MathF.Abs(m.m01*e.X)+MathF.Abs(m.m11*e.Y)+MathF.Abs(m.m21*e.Z);hy*=0.5f;if(cy-hy>h||cy+hy<h)continue;
   var L=o.info.layerIndex>=0&&o.info.layerIndex<b.stringTable.Count?b.stringTable[o.info.layerIndex].main:"";
   boxes.Add(new object[]{m.m30,m.m31,m.m32,m.m00,m.m01,m.m02,m.m10,m.m11,m.m12,m.m20,m.m21,m.m22,e.X,e.Y,e.Z,blk,L});}}
 File.WriteAllText(outDir+"/slice_"+args[1]+".json",JsonSerializer.Serialize(new{h,segs,boxes}));Console.WriteLine("segs "+segs.Count+" boxes "+boxes.Count);}
if(mode=="tris"){var inv=System.Globalization.CultureInfo.InvariantCulture;var bb=args[1].Split(',').Select(s=>float.Parse(s,inv)).ToArray();// x0,x1,y0,y1,z0,z1
 var tris=new List<object>();var boxes=new List<object>();
 foreach(var file in Directory.GetFiles(X+"environment/layout/exec/st30","*.mcol.*",SearchOption.AllDirectories)){using var fh=new FileHandler(file);var f=new McolFile(fh);f.Read();var b=f.bvh;var blk=Path.GetFileName(file).Split('.')[0];
  bool In(Vector3 v)=>v.X>=bb[0]&&v.X<=bb[1]&&v.Y>=bb[2]&&v.Y<=bb[3]&&v.Z>=bb[4]&&v.Z<=bb[5];
  foreach(var t in b.triangles){var a=b.vertices[t.posIndex1];var c=b.vertices[t.posIndex2];var d=b.vertices[t.posIndex3];if(!In(a)&&!In(c)&&!In(d))continue;
   var L=t.info.layerIndex>=0&&t.info.layerIndex<b.stringTable.Count?b.stringTable[t.info.layerIndex].main:"";
   tris.Add(new object[]{MathF.Round(a.X,3),MathF.Round(a.Y,3),MathF.Round(a.Z,3),MathF.Round(c.X,3),MathF.Round(c.Y,3),MathF.Round(c.Z,3),MathF.Round(d.X,3),MathF.Round(d.Y,3),MathF.Round(d.Z,3),blk,L});}
  foreach(var o in b.boxes){var m=o.box.Coord;var e=o.box.Extent;if(!In(new Vector3(m.m30,m.m31,m.m32)))continue;var L=o.info.layerIndex>=0&&o.info.layerIndex<b.stringTable.Count?b.stringTable[o.info.layerIndex].main:"";
   boxes.Add(new object[]{m.m30,m.m31,m.m32,m.m00,m.m01,m.m02,m.m10,m.m11,m.m12,m.m20,m.m21,m.m22,e.X,e.Y,e.Z,blk,L});}}
 File.WriteAllText(outDir+"/tris_"+args[2]+".json",JsonSerializer.Serialize(new{bb,tris,boxes}));Console.WriteLine("tris "+tris.Count+" boxes "+boxes.Count);}
if(mode=="voxel"){var inv=System.Globalization.CultureInfo.InvariantCulture;var bb=args[1].Split(',').Select(s=>float.Parse(s,inv)).ToArray();// x0,x1,y0,y1,z0,z1
 float V=0.1f;int NX=(int)MathF.Round((bb[1]-bb[0])/V),NY=(int)MathF.Round((bb[3]-bb[2])/V),NZ=(int)MathF.Round((bb[5]-bb[4])/V);var g=new byte[NX*NY*NZ];
 var skip=new HashSet<string>{"CPT_CameraOnly","CPT_EnemyHitTransparentWall"};var layerCount=new Dictionary<string,int>();
 void Set(Vector3 p,byte f){int i=(int)MathF.Floor((p.X-bb[0])/V),j=(int)MathF.Floor((p.Y-bb[2])/V),k=(int)MathF.Floor((p.Z-bb[4])/V);if(i<0||j<0||k<0||i>=NX||j>=NY||k>=NZ)return;g[(k*NX+i)*NY+j]|=f;}
 foreach(var file in Directory.GetFiles(X+"environment/layout/exec/st30","*.mcol.*",SearchOption.AllDirectories)){using var fh=new FileHandler(file);var f=new McolFile(fh);f.Read();var b=f.bvh;bool isT=Path.GetFileName(file).Contains("_t.");byte SB=(byte)(isT?1:4),UB=(byte)(isT?3:12);
  string Lay(int li)=>li>=0&&li<b.stringTable.Count?b.stringTable[li].main:"";
  foreach(var t in b.triangles){var L=Lay(t.info.layerIndex);if(skip.Contains(L))continue;var a=b.vertices[t.posIndex1];var c=b.vertices[t.posIndex2];var d=b.vertices[t.posIndex3];
   var mn=Vector3.Min(a,Vector3.Min(c,d));var mx=Vector3.Max(a,Vector3.Max(c,d));if(mx.X<bb[0]||mn.X>bb[1]||mx.Y<bb[2]||mn.Y>bb[3]||mx.Z<bb[4]||mn.Z>bb[5])continue;
   layerCount[(isT?"t:":"e:")+L]=layerCount.GetValueOrDefault((isT?"t:":"e:")+L)+1;
   var n=Vector3.Normalize(Vector3.Cross(c-a,d-a));byte fl=MathF.Abs(n.Y)>0.6f?UB:SB;
   float l1=(c-a).Length(),l2=(d-a).Length();int s1=Math.Max(1,(int)(l1/0.04f)),s2=Math.Max(1,(int)(l2/0.04f));
   for(int u=0;u<=s1;u++)for(int w=0;w<=s2;w++){float fu=(float)u/s1,fw=(float)w/s2;if(fu+fw>1.0001f)continue;Set(a+(c-a)*fu+(d-a)*fw,fl);}}
  foreach(var o in b.boxes){var L=Lay(o.info.layerIndex);if(skip.Contains(L))continue;var m=o.box.Coord;var e=o.box.Extent*0.5f;var ctr=new Vector3(m.m30,m.m31,m.m32);
   var ax=new Vector3(m.m00,m.m01,m.m02);var ay=new Vector3(m.m10,m.m11,m.m12);var az=new Vector3(m.m20,m.m21,m.m22);
   var r=MathF.Abs(ax.X)*e.X+MathF.Abs(ay.X)*e.Y+MathF.Abs(az.X)*e.Z;var ry=MathF.Abs(ax.Y)*e.X+MathF.Abs(ay.Y)*e.Y+MathF.Abs(az.Y)*e.Z;var rz=MathF.Abs(ax.Z)*e.X+MathF.Abs(ay.Z)*e.Y+MathF.Abs(az.Z)*e.Z;
   if(ctr.X+r<bb[0]||ctr.X-r>bb[1]||ctr.Y+ry<bb[2]||ctr.Y-ry>bb[3]||ctr.Z+rz<bb[4]||ctr.Z-rz>bb[5])continue;layerCount[(isT?"tbox:":"ebox:")+L]=layerCount.GetValueOrDefault((isT?"tbox:":"ebox:")+L)+1;
   for(float x=ctr.X-r;x<=ctr.X+r;x+=0.05f)for(float y=ctr.Y-ry;y<=ctr.Y+ry;y+=0.05f)for(float z=ctr.Z-rz;z<=ctr.Z+rz;z+=0.05f){var q=new Vector3(x,y,z)-ctr;if(MathF.Abs(Vector3.Dot(q,ax))<=e.X&&MathF.Abs(Vector3.Dot(q,ay))<=e.Y&&MathF.Abs(Vector3.Dot(q,az))<=e.Z){var top=new Vector3(x,y+0.1f,z)-ctr;bool isTop=!(MathF.Abs(Vector3.Dot(top,ax))<=e.X&&MathF.Abs(Vector3.Dot(top,ay))<=e.Y&&MathF.Abs(Vector3.Dot(top,az))<=e.Z);Set(new Vector3(x,y,z),isTop?UB:SB);}}}}
 File.WriteAllBytes(outDir+"/voxel_"+args[2]+".bin",g);File.WriteAllText(outDir+"/voxel_"+args[2]+".json",JsonSerializer.Serialize(new{bb,V,NX,NY,NZ,order="k,i,j (z,x,y); bit0 solid_t, bit1 up_t, bit2 solid_e, bit3 up_e",layers=layerCount}));Console.WriteLine($"voxel {NX}x{NY}x{NZ} "+string.Join(",",layerCount.Select(kv=>kv.Key+"="+kv.Value)));}