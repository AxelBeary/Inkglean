using System;
using System.IO;
using System.Reflection;
using System.IO.Compression;
using System.Diagnostics;
using System.Security.Cryptography;
[assembly: AssemblyVersion("1.5.1.0")]
[assembly: AssemblyProduct("Inkglean Windows Server")]
class Launcher {
 static int Main(string[] args) {
  try {
   AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
   AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
   bool smoke=args.Length==1 && args[0]=="--smoke-test";
   if (!smoke && args.Length!=0) throw new ArgumentException("Usage: Inkglean Windows Server [--smoke-test]");
   string home=Environment.GetEnvironmentVariable("INKGLEAN_SERVER_HOME");
   if(String.IsNullOrWhiteSpace(home)) home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"InkgleanServer");
   if(smoke) home=Path.Combine(home,"smoke-"+Guid.NewGuid().ToString("N"));
   home=Path.GetFullPath(home); Directory.CreateDirectory(home);
   try { return Launch(home,smoke); }
   finally {
    // Dispose the child and instance.lock before deleting this invocation's temporary home.
    if(smoke && Directory.Exists(home)) DeleteRunDirectory(home);
   }
  } catch(Exception e) {Console.Error.WriteLine("Inkglean: "+e.Message);return 1;}
 }

 // Use the same extended path format for cleanup as for payload extraction.
 static void DeleteRunDirectory(string path) {
   Directory.Delete(path.StartsWith(@"\\",StringComparison.Ordinal) ? path : @"\\?\"+path,true);
 }

 static int Launch(string home,bool smoke) {
   using(var guard=new FileStream(Path.Combine(home,"instance.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None)) {
    var assembly=Assembly.GetExecutingAssembly();
    var dir=Path.Combine(home,"runtime-"+assembly.ManifestModule.ModuleVersionId.ToString("N").Substring(0,12));
    if(!Directory.Exists(dir)) {
     var temp=dir+"-"+Guid.NewGuid().ToString("N").Substring(0,8);Directory.CreateDirectory(temp);
     try {
      using(var s=assembly.GetManifestResourceStream("payload")) using(var zip=new ZipArchive(s,ZipArchiveMode.Read)) {
       foreach(var entry in zip.Entries) {
        string path=Path.GetFullPath(Path.Combine(temp,entry.FullName));
        if(!path.StartsWith(temp+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)) throw new IOException("Invalid archive path");
        if(path.StartsWith(@"\\")) throw new IOException("Use a local disk for runtime files"); path=@"\\?\"+path; Directory.CreateDirectory(Path.GetDirectoryName(path)); using(var input=entry.Open())using(var output=new FileStream(path,FileMode.CreateNew)) input.CopyTo(output);
       }
      }
      Directory.Move(temp,dir);
     } catch {
      try { if(Directory.Exists(temp)) DeleteRunDirectory(temp); } catch {}
      throw;
     }
    }
    var ps=new ProcessStartInfo(Path.Combine(dir,"node.exe"),"server/start.mjs"+(smoke?" --smoke-test":"")); ps.UseShellExecute=false; ps.WorkingDirectory=dir; ps.EnvironmentVariables["INKGLEAN_SERVER_HOME"]=home;
    foreach(var key in new[]{"NODE_OPTIONS","NODE_PATH","DOTENV_CONFIG_PATH"}) ps.EnvironmentVariables.Remove(key);
    Console.CancelKeyPress+=(sender,ev)=>{ev.Cancel=true;};
    using(var child=Process.Start(ps)) {child.WaitForExit();return child.ExitCode;}
   }
 }
}
