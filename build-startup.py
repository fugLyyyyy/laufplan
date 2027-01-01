"""Generate one classic JS startup file from the existing isolated ES modules."""
from pathlib import Path
import re
root=Path(__file__).parent
version='2.1.0'
order=['plan','parse','analyse','rules','coach','report','store','version','app']
parts=["(function(){'use strict';\n"
       "if(!Array.prototype.at)Object.defineProperty(Array.prototype,'at',{value:function(i){return this[i<0?this.length+i:i];},configurable:true,writable:true});\n"
       "if(!Array.prototype.findLast)Object.defineProperty(Array.prototype,'findLast',{value:function(fn){for(var i=this.length-1;i>=0;i--)if(fn(this[i],i,this))return this[i];},configurable:true,writable:true});\n"
       "if(!window.structuredClone)window.structuredClone=function(obj){return JSON.parse(JSON.stringify(obj));};\n"
       "const modules=Object.create(null);\n"]
for name in order:
    s=(root/('app-ui-2.1.0.js' if name=='app' else 'js/'+name+'.js')).read_text()
    if name=='version': s=f"export const APP_VERSION = '{version}';\n"
    exports=re.findall(r'^export (?:const|function) (\w+)',s,re.M)
    def imp(m):
        names=', '.join(re.sub(r'\s+as\s+', ': ', n.strip()) for n in m[1].split(','))
        return f'const {{{names}}}=modules[{m[2]!r}];'
    s, count=re.subn(r"^import\s+\{([^}]+)\}\s+from\s+'\./(\w+)\.js';",imp,s,flags=re.M)
    s=re.sub(r'^export (?=(?:const|function) )','',s,flags=re.M)
    assert not re.search(r'^(?:import|export)\s', s,re.M), name
    parts.append(f"modules[{name!r}]=(function(){{\n{s}\nreturn {{{','.join(exports)}}};\n}})();\n")
parts.append("})();\n")
(root/f'laufcoach-{version}.js').write_text(''.join(parts))
